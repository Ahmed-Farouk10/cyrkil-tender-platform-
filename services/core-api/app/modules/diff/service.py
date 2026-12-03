"""Business logic for atomic addendum ingestion and structured version diffing."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.core.metrics import ADDENDUM_DIFF_DURATION
from app.db.models import (
    BoqItem,
    LandedCostQuote,
    OutboxEvent,
    SupplierEvaluation,
    TenderClause,
    TenderDocument,
    TenderVersion,
)
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.deadlines.service import format_deadline
from app.modules.diff.repository import DiffRepository
from app.modules.diff.rules import evaluate_supplier_certs
from app.modules.items.schemas import MAX_ITEMS, DeliveryPlace, OfficialItem, official_item_row, to_quantity


class ClauseUpdateInput(BaseModel):
    """Clause created or updated by an official addendum."""

    clause_ref: str
    page_number: int = 1
    category: str = "TECHNICAL"
    requirement_text: str
    verbatim_quote: str


class AddendumIngestRequest(BaseModel):
    """Payload for ingesting an official corrigendum/addendum under the same tender."""

    version_number: int | None = None
    addendum_ref: str
    eforms_tags: list[str] = Field(default_factory=list)
    required_certs: list[str] = Field(default_factory=list)
    # Facts of the newer official notice; null or empty means "not read", so the previous ones are kept.
    items: list[OfficialItem] | None = Field(default=None, max_length=MAX_ITEMS)
    delivery_place: list[DeliveryPlace] | None = Field(default=None, max_length=MAX_ITEMS)
    closing_at_utc: datetime | None = None
    buyer_timezone: str | None = None
    closing_time_published: bool = True
    timezone_published: bool = True
    enquiry_deadline_utc: datetime | None = None
    bid_validity_days: int = 120
    official_source_url: str
    changes_summary: list[str] = Field(default_factory=list)
    clause_updates: list[ClauseUpdateInput] = Field(default_factory=list)
    document_filename: str
    document_sha256: str


class SupplierDeltaItem(BaseModel):
    """Supplier compliance comparison between two tender versions."""

    supplier_id: UUID
    legal_name: str
    from_status: str | None
    to_status: str | None
    gap_reasons: list[str] = Field(default_factory=list)


class AddendumIngestResponse(BaseModel):
    """Response returned after atomic addendum ingestion and impact propagation."""

    tender_id: UUID
    tender_version_id: UUID
    version_number: int
    addendum_ref: str
    tender_status: str
    cancelled_reminders: int
    re_evaluated_suppliers: list[SupplierDeltaItem]
    needs_reapproval_sections: list[str]


class ClauseDiffItem(BaseModel):
    """Structured clause difference between two versions."""

    clause_ref: str
    change_kind: str  # ADDED | MODIFIED | REMOVED | UNCHANGED
    from_requirement_text: str | None = None
    to_requirement_text: str | None = None
    from_verbatim_quote: str | None = None
    to_verbatim_quote: str | None = None
    category: str


class SectionReapprovalItem(BaseModel):
    """Bid section status summary with named reviewer."""

    section_id: UUID
    section_key: str
    status: str
    assigned_reviewer_id: UUID | None = None
    assigned_reviewer_name: str | None = None
    version: int


class TenderDiffResponse(BaseModel):
    """Structured diff between two versions of the same tender."""

    tender_id: UUID
    from_version: int
    to_version: int
    eforms_tags: list[str] = Field(default_factory=list)
    clause_diffs: list[ClauseDiffItem]
    affected_boq_items: list[dict[str, Any]]
    supplier_compliance_deltas: list[SupplierDeltaItem]
    deadline_delta: dict[str, Any]
    needs_reapproval_sections: list[SectionReapprovalItem]


def _clone_item(item: BoqItem, version_id: UUID, required_certs: list[str]) -> BoqItem:
    kept = {
        c.key: getattr(item, c.key)
        for c in BoqItem.__table__.columns
        if c.key not in ("id", "tender_version_id", "required_certs_json")
    }
    return BoqItem(id=uuid4(), tender_version_id=version_id, required_certs_json=required_certs, **kept)


class DiffService:
    """Service layer for addendum ingestion and version comparison."""

    def __init__(
        self,
        repository: DiffRepository | None = None,
        audit_service: AuditService | None = None,
        idempotency_service: IdempotencyService | None = None,
    ) -> None:
        self._repository = repository or DiffRepository()
        self._audit = audit_service or AuditService()
        self._idempotency = idempotency_service or IdempotencyService()

    def _carry_items(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        version_id: UUID,
        previous: list[BoqItem],
        payload: AddendumIngestRequest,
        *,
        evaluated: set[UUID],
    ) -> dict[UUID, BoqItem]:
        """Items of the new version; returns previous item id -> new row.

        Items the newer notice publishes replace the earlier official ones with the same code. Uploaded
        items, and dropped lots that suppliers or a confirmation still depend on, are carried over.
        """

        def certs(item: BoqItem) -> list[str]:
            return list(payload.required_certs) if payload.required_certs else list(item.required_certs_json)

        mapping: dict[UUID, BoqItem] = {}
        replaceable = {item.item_code: item for item in previous if item.source != "DOCUMENT"}
        published = {item.item_code: item for item in payload.items or []}
        for code, facts in published.items():
            row = official_item_row(tenant_id, version_id, facts)
            old = replaceable.get(code)
            if old is not None:
                row.required_certs_json = certs(old)
                row.hs_code, row.match_status, row.details_json = old.hs_code, old.match_status, old.details_json
                unchanged = (old.description, old.quantity, old.unit_of_measure) == (
                    facts.description,
                    to_quantity(facts.quantity),
                    facts.unit,
                )
                if unchanged:
                    row.verification_status = old.verification_status
                    row.confirmed_by, row.confirmed_at = old.confirmed_by, old.confirmed_at
                else:
                    row.match_status = "NEEDS_REVIEW"
                mapping[old.id] = row
            session.add(row)
        for item in previous:
            if item.id in mapping:
                continue
            if published and item.source in ("OFFICIAL_NOTICE", "PLACEHOLDER"):
                if item.id not in evaluated and not item.required_certs_json and item.confirmed_at is None:
                    continue
            mapping[item.id] = _clone_item(item, version_id, certs(item))
            session.add(mapping[item.id])
        return mapping

    async def ingest_addendum(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: AddendumIngestRequest,
    ) -> tuple[int, dict[str, Any]]:
        """Atomically ingest an official addendum and propagate impact across all modules."""
        await set_tenant_context(session, tenant_id)
        endpoint = f"POST:/api/v1/tenders/{tender_id}/addenda/ingest"
        request_hash = self._idempotency.compute_request_hash(payload.model_dump(mode="json"))

        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        if cached is not None:
            return cached["status_code"], cached["body"]

        tender = await self._repository.get_tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")

        prev_version = (
            await self._repository.get_version_by_id_with_clauses(
                session, tenant_id, tender.current_version_id
            )
            if tender.current_version_id is not None
            else None
        )
        if prev_version is None:
            raise HTTPException(status_code=409, detail="Tender has no active base version.")

        max_ver_num = max((v.version_number for v in tender.versions), default=prev_version.version_number)
        next_version_number = payload.version_number or (max_ver_num + 1)

        # 1. Create new TenderVersion (same tender.id) + Document + Clauses + BoQ items
        new_version_id = uuid4()
        new_version = TenderVersion(
            id=new_version_id,
            tenant_id=tenant_id,
            tender_id=tender.id,
            version_number=next_version_number,
            change_type="OFFICIAL_CORRIGENDUM",
            closing_at_utc=payload.closing_at_utc,
            buyer_timezone=payload.buyer_timezone or prev_version.buyer_timezone,
            closing_time_published=payload.closing_time_published,
            timezone_published=payload.timezone_published,
            enquiry_deadline_utc=payload.enquiry_deadline_utc,
            bid_validity_days=payload.bid_validity_days,
            deadline_status="EXTENDED" if payload.closing_at_utc != prev_version.closing_at_utc else "ACTIVE",
            official_source_url=payload.official_source_url,
            delivery_place=(
                [p.model_dump() for p in payload.delivery_place]
                if payload.delivery_place
                else prev_version.delivery_place
            ),
        )
        session.add(new_version)
        await session.flush()

        doc = TenderDocument(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_version_id=new_version_id,
            filename=payload.document_filename,
            doc_kind="CORRIGENDUM",
            sha256_hash=payload.document_sha256,
            is_restricted=False,
            storage_uri=f"s3://cyrk-tenders/{tenant_id}/{tender.id}/v{next_version_number}/{payload.document_filename}",
        )
        session.add(doc)

        updates_by_ref = {c.clause_ref: c for c in payload.clause_updates}
        seen_refs: set[str] = set()
        for prev_clause in prev_version.clauses:
            seen_refs.add(prev_clause.clause_ref)
            upd = updates_by_ref.get(prev_clause.clause_ref)
            session.add(
                TenderClause(
                    id=uuid4(),
                    tenant_id=tenant_id,
                    tender_version_id=new_version_id,
                    clause_ref=prev_clause.clause_ref,
                    page_number=upd.page_number if upd else prev_clause.page_number,
                    category=upd.category if upd else prev_clause.category,
                    requirement_text=upd.requirement_text if upd else prev_clause.requirement_text,
                    verbatim_quote=upd.verbatim_quote if upd else prev_clause.verbatim_quote,
                    verification_status="NEEDS_REVIEW" if upd else prev_clause.verification_status,
                    ai_disclosure="AI SYSTEM — NOT A HUMAN",
                )
            )
        for upd in payload.clause_updates:
            if upd.clause_ref not in seen_refs:
                session.add(
                    TenderClause(
                        id=uuid4(),
                        tenant_id=tenant_id,
                        tender_version_id=new_version_id,
                        clause_ref=upd.clause_ref,
                        page_number=upd.page_number,
                        category=upd.category,
                        requirement_text=upd.requirement_text,
                        verbatim_quote=upd.verbatim_quote,
                        verification_status="NEEDS_REVIEW",
                        ai_disclosure="AI SYSTEM — NOT A HUMAN",
                    )
                )

        prev_boq_items = await self._repository.list_boq_items(session, tenant_id, prev_version.id)
        prev_evals = await self._repository.list_supplier_evaluations_with_suppliers(
            session, tenant_id, prev_version.id
        )
        boq_map = self._carry_items(
            session,
            tenant_id,
            new_version_id,
            prev_boq_items,
            payload,
            evaluated={ev.boq_item_id for ev, _ in prev_evals},
        )
        await session.flush()

        # 2. Update Tender pointer, version, and status
        tender.current_version_id = new_version_id
        tender.version += 1
        tender.status = "NEEDS_REAPPROVAL"

        # 3. Deterministically re-evaluate suppliers & clone LandedCostQuote rows
        supplier_ids = list({ev.supplier_id for ev, _ in prev_evals})
        certs_by_supplier = await self._repository.list_certificates_for_suppliers(
            session, tenant_id, supplier_ids
        )
        quotes_by_eval = await self._repository.list_landed_cost_quotes_by_eval_ids(
            session, tenant_id, [ev.id for ev, _ in prev_evals]
        )

        ref_closing_date = (
            payload.closing_at_utc.date()
            if payload.closing_at_utc is not None
            else datetime.now(UTC).date()
        )
        min_valid_date = ref_closing_date + timedelta(days=payload.bid_validity_days)

        supplier_deltas: list[SupplierDeltaItem] = []
        for prev_ev, supplier in prev_evals:
            new_boq = boq_map.get(prev_ev.boq_item_id)
            req_certs = (
                list(new_boq.required_certs_json)
                if new_boq is not None
                else list(payload.required_certs)
            )
            supplier_certs = certs_by_supplier.get(supplier.id, [])
            new_status, gap_reasons = evaluate_supplier_certs(
                certs=supplier_certs,
                required_certs=req_certs,
                min_valid_date=min_valid_date,
            )

            new_eval_id = uuid4()
            session.add(
                SupplierEvaluation(
                    id=new_eval_id,
                    tenant_id=tenant_id,
                    boq_item_id=new_boq.id if new_boq is not None else prev_ev.boq_item_id,
                    supplier_id=supplier.id,
                    tender_version_id=new_version_id,
                    compliance_status=new_status,
                    gap_reasons_json=gap_reasons,
                    version=1,
                )
            )
            await session.flush()
            for q in quotes_by_eval.get(prev_ev.id, []):
                session.add(
                    LandedCostQuote(
                        id=uuid4(),
                        tenant_id=tenant_id,
                        supplier_evaluation_id=new_eval_id,
                        incoterm=q.incoterm,
                        currency=q.currency,
                        pricing_basis=q.pricing_basis,
                        goods_value=q.goods_value,
                        freight_cost=q.freight_cost,
                        insurance_cost=q.insurance_cost,
                        customs_duty=q.customs_duty,
                        handling_inland_cost=q.handling_inland_cost,
                        bank_guarantee_fee=q.bank_guarantee_fee,
                        total_landed_cost=q.total_landed_cost,
                        transit_days=q.transit_days,
                        duty_exempt=q.duty_exempt,
                        version=q.version,
                    )
                )

            supplier_deltas.append(
                SupplierDeltaItem(
                    supplier_id=supplier.id,
                    legal_name=supplier.legal_name,
                    from_status=prev_ev.compliance_status,
                    to_status=new_status,
                    gap_reasons=gap_reasons,
                )
            )

        # 4. Transition APPROVED and IN_REVIEW BidSections to NEEDS_REAPPROVAL
        sections_with_names = await self._repository.list_bid_sections_with_reviewers(
            session, tenant_id, tender.id
        )
        default_reviewer_id = await self._repository.get_default_technical_reviewer_id(
            session, tenant_id
        )
        needs_reapproval_keys: list[str] = []
        for section, _reviewer_name in sections_with_names:
            if section.status in {"APPROVED", "IN_REVIEW"}:
                section.status = "NEEDS_REAPPROVAL"
                section.version += 1
                if section.assigned_reviewer_id is None and default_reviewer_id is not None:
                    section.assigned_reviewer_id = default_reviewer_id
                needs_reapproval_keys.append(section.section_key)

        # 5. Cancel PENDING deadline reminders & emit new OutboxEvents
        cancelled_count = await self._repository.cancel_pending_deadline_reminders(
            session, tenant_id, tender.id
        )
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender.id,
                event_type="ADDENDUM_INGESTED",
                payload_json={
                    "addendum_ref": payload.addendum_ref,
                    "version_number": next_version_number,
                    "eforms_tags": payload.eforms_tags,
                    "changes_summary": payload.changes_summary,
                },
                status="PENDING",
            )
        )
        if payload.closing_at_utc is not None:
            session.add(
                OutboxEvent(
                    id=uuid4(),
                    tenant_id=tenant_id,
                    tender_id=tender.id,
                    event_type=f"DEADLINE_REMINDER_V{next_version_number}",
                    payload_json={
                        "version_number": next_version_number,
                        "closing_at_utc": payload.closing_at_utc.astimezone(UTC).isoformat(),
                    },
                    status="PENDING",
                    scheduled_for_utc=payload.closing_at_utc - timedelta(days=7),
                )
            )

        # 6. Append hash-chained audit events
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender.id,
            actor_id=actor_id,
            action="ADDENDUM_INGESTED",
            entity_type="TENDER_VERSION",
            entity_id=new_version_id,
            payload={
                "addendum_ref": payload.addendum_ref,
                "version_number": next_version_number,
                "eforms_tags": payload.eforms_tags,
                "document_sha256": payload.document_sha256,
                "changes_summary": payload.changes_summary,
            },
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender.id,
            actor_id=actor_id,
            action="ADDENDUM_IMPACT_PROPAGATED",
            entity_type="TENDER",
            entity_id=tender.id,
            payload={
                "from_version": prev_version.version_number,
                "to_version": next_version_number,
                "cancelled_reminders": cancelled_count,
                "needs_reapproval_sections": needs_reapproval_keys,
                "non_compliant_suppliers": [
                    d.legal_name for d in supplier_deltas if d.to_status == "NON_COMPLIANT"
                ],
            },
        )

        response_model = AddendumIngestResponse(
            tender_id=tender.id,
            tender_version_id=new_version_id,
            version_number=next_version_number,
            addendum_ref=payload.addendum_ref,
            tender_status=tender.status,
            cancelled_reminders=cancelled_count,
            re_evaluated_suppliers=supplier_deltas,
            needs_reapproval_sections=needs_reapproval_keys,
        )
        body = response_model.model_dump(mode="json")

        saved = await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=body,
        )
        await session.commit()
        return saved["status_code"], saved["body"]

    async def get_version_diff(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        from_version: int = 1,
        to_version: int = 2,
        user_timezone: str = "UTC",
    ) -> TenderDiffResponse:
        """Compute structured clause, BOQ, supplier, deadline, and section diff between versions."""
        with ADDENDUM_DIFF_DURATION.time():
            return await self._compute_version_diff(
                session, tenant_id, tender_id, from_version, to_version, user_timezone
            )

    async def _compute_version_diff(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        from_version: int,
        to_version: int,
        user_timezone: str,
    ) -> TenderDiffResponse:
        v_from = await self._repository.get_version_with_clauses(
            session, tenant_id, tender_id, from_version
        )
        v_to = await self._repository.get_version_with_clauses(
            session, tenant_id, tender_id, to_version
        )
        if v_from is not None and v_to is None:
            raise HTTPException(
                status_code=404,
                detail={
                    "code": "ADDENDUM_NOT_INGESTED",
                    "message": f"Tender version {to_version} has not been ingested yet.",
                },
            )
        if v_from is None or v_to is None:
            raise HTTPException(
                status_code=404,
                detail=f"Requested tender versions ({from_version} -> {to_version}) not found.",
            )

        from_clauses = {c.clause_ref: c for c in v_from.clauses}
        to_clauses = {c.clause_ref: c for c in v_to.clauses}
        all_refs = sorted(set(from_clauses) | set(to_clauses))

        clause_diffs: list[ClauseDiffItem] = []
        for ref in all_refs:
            cf = from_clauses.get(ref)
            ct = to_clauses.get(ref)
            if cf is None and ct is not None:
                clause_diffs.append(
                    ClauseDiffItem(
                        clause_ref=ref,
                        change_kind="ADDED",
                        to_requirement_text=ct.requirement_text,
                        to_verbatim_quote=ct.verbatim_quote,
                        category=ct.category,
                    )
                )
            elif cf is not None and ct is None:
                clause_diffs.append(
                    ClauseDiffItem(
                        clause_ref=ref,
                        change_kind="REMOVED",
                        from_requirement_text=cf.requirement_text,
                        from_verbatim_quote=cf.verbatim_quote,
                        category=cf.category,
                    )
                )
            elif cf is not None and ct is not None:
                changed = (
                    cf.requirement_text != ct.requirement_text
                    or cf.verbatim_quote != ct.verbatim_quote
                )
                clause_diffs.append(
                    ClauseDiffItem(
                        clause_ref=ref,
                        change_kind="MODIFIED" if changed else "UNCHANGED",
                        from_requirement_text=cf.requirement_text,
                        to_requirement_text=ct.requirement_text,
                        from_verbatim_quote=cf.verbatim_quote,
                        to_verbatim_quote=ct.verbatim_quote,
                        category=ct.category,
                    )
                )

        boq_from = {b.item_code: b for b in await self._repository.list_boq_items(session, tenant_id, v_from.id)}
        boq_to = {b.item_code: b for b in await self._repository.list_boq_items(session, tenant_id, v_to.id)}
        affected_boq: list[dict[str, Any]] = []
        for code in sorted(set(boq_from) | set(boq_to)):
            bf = boq_from.get(code)
            bt = boq_to.get(code)
            from_certs = list(bf.required_certs_json) if bf else []
            to_certs = list(bt.required_certs_json) if bt else []
            if from_certs != to_certs or bf is None or bt is None:
                affected_boq.append(
                    {
                        "item_code": code,
                        "description": (bt or bf).description,
                        "from_required_certs": from_certs,
                        "to_required_certs": to_certs,
                    }
                )

        evals_from = {
            ev.supplier_id: (ev, sup)
            for ev, sup in await self._repository.list_supplier_evaluations_with_suppliers(
                session, tenant_id, v_from.id
            )
        }
        evals_to = {
            ev.supplier_id: (ev, sup)
            for ev, sup in await self._repository.list_supplier_evaluations_with_suppliers(
                session, tenant_id, v_to.id
            )
        }
        supplier_deltas: list[SupplierDeltaItem] = []
        for sid in sorted(set(evals_from) | set(evals_to), key=str):
            pair_f = evals_from.get(sid)
            pair_t = evals_to.get(sid)
            sup = (pair_t or pair_f)[1]
            supplier_deltas.append(
                SupplierDeltaItem(
                    supplier_id=sid,
                    legal_name=sup.legal_name,
                    from_status=pair_f[0].compliance_status if pair_f else None,
                    to_status=pair_t[0].compliance_status if pair_t else None,
                    gap_reasons=list(pair_t[0].gap_reasons_json) if pair_t else [],
                )
            )

        sections = await self._repository.list_bid_sections_with_reviewers(
            session, tenant_id, tender_id
        )
        reapproval_sections = [
            SectionReapprovalItem(
                section_id=sec.id,
                section_key=sec.section_key,
                status=sec.status,
                assigned_reviewer_id=sec.assigned_reviewer_id,
                assigned_reviewer_name=reviewer_name,
                version=sec.version,
            )
            for sec, reviewer_name in sections
            if sec.status == "NEEDS_REAPPROVAL"
        ]

        audit_payload = await self._repository.get_latest_addendum_audit_payload(
            session, tenant_id, tender_id, to_version
        )
        eforms_tags = list(audit_payload.get("eforms_tags", [])) if audit_payload else []

        deadline_delta = {
            "from": format_deadline(v_from, user_timezone=user_timezone),
            "to": format_deadline(v_to, user_timezone=user_timezone),
        }

        return TenderDiffResponse(
            tender_id=tender_id,
            from_version=from_version,
            to_version=to_version,
            eforms_tags=eforms_tags,
            clause_diffs=clause_diffs,
            affected_boq_items=affected_boq,
            supplier_compliance_deltas=supplier_deltas,
            deadline_delta=deadline_delta,
            needs_reapproval_sections=reapproval_sections,
        )
