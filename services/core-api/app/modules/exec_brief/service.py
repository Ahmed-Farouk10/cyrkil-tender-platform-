"""Executive brief: assembles the SWOT and compliance matrix from stored facts, records hide and add decisions, and approves.

Writes are idempotent and audited, with an outbox event in the same transaction. Only the authorised signatory may
approve. Nothing here calls a model: every bullet is a rule over a stored fact, and every value carries its citation.
"""

import hashlib
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.document_store import document_key, document_store_from_settings
from app.core.idempotency import IdempotencyService
from app.db.models import BidOutcome, OutboxEvent, Tender, TenderDocument, TenderVersion
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.bid_file.repository import BidFileRepository
from app.modules.bid_file.rules import ClauseFacts, clause_role
from app.modules.bid_file.service import BidFileService, _closing_date
from app.modules.document_history.repository import DocumentHistoryRepository
from app.modules.exec_brief.labels import BULLET_TEXT, SANCTIONS_STATUS_TEXT
from app.modules.exec_brief.repository import ExecBriefRepository
from app.modules.exec_brief.rules import (
    METHOD,
    AwardFact,
    BriefFacts,
    CertFact,
    ClauseFact,
    ClosingMoved,
    Compliance,
    CoverageFact,
    OpenItem,
    OptionFact,
    QuoteFact,
    SignalFact,
    SupplierFact,
    WinFact,
    build_swot,
    compliance_matrix,
    facts_payload,
    input_hash,
)
from app.modules.exec_brief.schemas import (
    AddedItem,
    AddRequest,
    ApproveRequest,
    ApproveResponse,
    ExecContext,
    BulletItem,
    CitationItem,
    ComplianceItem,
    ConfirmedSectorCitation,
    EvidenceItem,
    ExecBriefResponse,
    ExecDocumentItem,
    HiddenItem,
    HideRequest,
    SignOffItem,
    SummaryItem,
)
from app.modules.governance.repository import GovernanceRepository
from app.modules.governance.service import SIGNATORY_ROLE
from app.modules.reports.render import render_typst
from app.modules.reports.schemas import (
    BriefDocument,
    ComplianceRow,
    Cover,
    Reference,
    RefText,
    Swot,
)
from app.modules.reports.service import BriefReportService
from app.modules.sanctions.repository import SanctionsRepository
from app.modules.sanctions.schemas import ScreeningRecord
from app.modules.sector_fields.repository import SectorFieldRepository
from app.modules.sector_fields.schemas import SectorFieldItem
from app.modules.shipping_requirements.service import ShippingRequirementsService

QUADRANT_ORDER = ("STRENGTH", "WEAKNESS", "OPPORTUNITY", "THREAT")
REPORT_KIND = {"CLAUSE": "CLAUSE", "VERSION": "DOCUMENT", "DOCUMENT": "DOCUMENT", "AWARD": "AWARD", "SECTOR_FIELD": "DOCUMENT"}
APPROVED_DOCUMENT_NAME = "Executive brief"


@dataclass
class _Assembly:
    tender: Tender
    version: TenderVersion
    facts: BriefFacts
    today: date
    bullets: list[dict[str, Any]]
    compliance: list[Compliance]
    documents: list[ExecDocumentItem]
    # Every id a person may cite when adding a point, with how a reference to it is shown in the PDF.
    citable: dict[str, tuple[str, str, int | None, str | None]] = field(default_factory=dict)
    confirmed_sector_fields: list[ConfirmedSectorCitation] = field(default_factory=list)


def _plain_kind(kind: str) -> str:
    return REPORT_KIND.get(kind, "FACT")


class ExecBriefService:
    def __init__(
        self,
        repository: ExecBriefRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
        store: Any | None = None,
    ) -> None:
        self._repository = repository or ExecBriefRepository()
        self._bid = BidFileRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()
        self._history = DocumentHistoryRepository()
        self._sector_fields = SectorFieldRepository()
        self._reports = BriefReportService()
        self._store = store

    # ---- reads -------------------------------------------------------------------------------------------------

    async def view(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, context: ExecContext
    ) -> ExecBriefResponse:
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        row = await self._repository.get_or_create(session, tenant_id, tender_id)
        assembly = await self._assemble(session, tenant_id, tender_id, row, context)
        digest = self._digest(assembly, row)
        await self._sync_status(session, tenant_id, actor_id, row, digest, tender_id)
        await session.commit()
        return self._response(assembly, row, digest)

    async def document_bytes(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, lang: str, as_source: bool, context: ExecContext
    ) -> bytes:
        await set_tenant_context(session, tenant_id)
        row = await self._repository.get_or_create(session, tenant_id, tender_id)
        assembly = await self._assemble(session, tenant_id, tender_id, row, context)
        digest = self._digest(assembly, row)
        status = self._effective_status(row, digest)
        document = self._brief_document(assembly, row, lang, status)
        await session.commit()
        if as_source:
            return render_typst(document).encode("utf-8")
        return self._reports.pdf(document)

    # ---- writes ------------------------------------------------------------------------------------------------

    async def hide(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, idempotency_key: str, payload: HideRequest
    ) -> ExecBriefResponse:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/exec-brief/hide"
        request_hash = self._idempotency.compute_request_hash(payload.model_dump(mode="json"))
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return ExecBriefResponse.model_validate(cached)

        row = await self._repository.get_or_create(session, tenant_id, tender_id)
        assembly = await self._assemble(session, tenant_id, tender_id, row, payload.context)
        if (payload.code, payload.ref_id) not in {(b["code"], b["citation"]["ref_id"]) for b in assembly.bullets}:
            raise HTTPException(status_code=422, detail={"code": "BULLET_NOT_FOUND"})
        if any(h["code"] == payload.code and h["ref_id"] == payload.ref_id for h in row.hidden_bullets):
            raise HTTPException(status_code=422, detail={"code": "ALREADY_HIDDEN"})

        now = datetime.now(UTC)
        entry = {"code": payload.code, "ref_id": payload.ref_id, "reason": payload.reason, "by": str(actor_id), "at": now.isoformat()}
        row.hidden_bullets = [*row.hidden_bullets, entry]
        digest = self._digest(assembly, row)
        await self._sync_status(session, tenant_id, actor_id, row, digest, tender_id)
        await self._record(session, tenant_id, actor_id, tender_id, "EXEC_BRIEF_UPDATED", row.id, {"action": "HIDE", **entry})

        result = self._response(assembly, row, digest)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def add(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, idempotency_key: str, payload: AddRequest
    ) -> ExecBriefResponse:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/exec-brief/add"
        request_hash = self._idempotency.compute_request_hash(payload.model_dump(mode="json"))
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return ExecBriefResponse.model_validate(cached)

        row = await self._repository.get_or_create(session, tenant_id, tender_id)
        assembly = await self._assemble(session, tenant_id, tender_id, row, payload.context)
        if payload.citation_ref not in assembly.citable:
            raise HTTPException(status_code=422, detail={"code": "CITATION_NOT_FOUND"})

        now = datetime.now(UTC)
        entry = {
            "quadrant": payload.quadrant,
            "text": payload.text,
            "citation_ref": payload.citation_ref,
            "by": str(actor_id),
            "at": now.isoformat(),
        }
        row.added_bullets = [*row.added_bullets, entry]
        digest = self._digest(assembly, row)
        await self._sync_status(session, tenant_id, actor_id, row, digest, tender_id)
        await self._record(session, tenant_id, actor_id, tender_id, "EXEC_BRIEF_UPDATED", row.id, {"action": "ADD", **entry})

        result = self._response(assembly, row, digest)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def approve(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: ApproveRequest,
    ) -> ApproveResponse:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/exec-brief/approve"
        request_hash = self._idempotency.compute_request_hash(payload.model_dump(mode="json"))
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id, [SIGNATORY_ROLE])
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return ApproveResponse.model_validate(cached)

        row = await self._repository.get_or_create(session, tenant_id, tender_id)
        assembly = await self._assemble(session, tenant_id, tender_id, row, payload.context)
        if assembly.facts.decision is None:
            raise HTTPException(status_code=409, detail={"code": "DECISION_REQUIRED"})
        digest = self._digest(assembly, row)
        name = await self._repository.user_name(session, tenant_id, actor_id) or str(actor_id)
        now = datetime.now(UTC)
        document = self._brief_document(assembly, row, payload.lang, "APPROVED", approved_by=name, approved_at=now)
        pdf = self._reports.pdf(document)
        sha = hashlib.sha256(pdf).hexdigest()

        version_number = await self._history.next_version_number(session, tenant_id, tender_id, APPROVED_DOCUMENT_NAME)
        store = self._store or document_store_from_settings(settings)
        key = document_key(tenant_id, tender_id, version_number, sha, "pdf")
        await store.put(key, pdf, "application/pdf")
        stored = TenderDocument(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_version_id=assembly.version.id,
            filename=f"executive-brief-v{version_number}.pdf",
            doc_kind="EXEC_BRIEF",
            sha256_hash=sha,
            is_restricted=False,
            storage_uri=f"{store.scheme}://{key}",
            extracted_text=None,
            storage_key=key,
            content_type="application/pdf",
            size_bytes=len(pdf),
        )
        session.add(stored)
        await session.flush()
        version_row = await self._history.add_version(
            session,
            tenant_id,
            tender_id,
            actor_id,
            {
                "document_name": APPROVED_DOCUMENT_NAME,
                "version_number": version_number,
                "sha256": sha,
                "source": "EXEC_BRIEF",
                "change_note": f"Approved executive brief (inputs {digest[:12]})",
                "extracted_text": None,
                "tender_document_id": stored.id,
            },
        )

        row.status = "APPROVED"
        row.input_hash = digest
        row.approved_by = actor_id
        row.approved_by_name = name
        row.approved_at = now
        row.approved_tender_version_id = assembly.version.id
        row.approved_pdf_document_version_id = version_row.id
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            "EXEC_BRIEF_APPROVED",
            row.id,
            {"input_hash": digest, "pdf_sha256": sha, "document_version_id": str(version_row.id), "version_number": version_number},
        )

        result = ApproveResponse(
            status="APPROVED",
            approved_by_name=name,
            approved_at=now,
            document_version_id=version_row.id,
            input_hash=digest,
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    # ---- assembly ----------------------------------------------------------------------------------------------

    async def _assemble(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, row: Any, context: ExecContext
    ) -> _Assembly:
        tender = await self._bid.get_tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        if tender.current_version_id is None:
            raise HTTPException(status_code=409, detail={"code": "NO_BASE_VERSION"})
        version = await self._bid.get_version(session, tenant_id, tender_id, tender.current_version_id)
        if version is None:
            raise HTTPException(status_code=409, detail={"code": "NO_BASE_VERSION"})
        today = datetime.now(UTC).date()

        checklist = (await BidFileService().card(session, tenant_id, tender_id)).checklist
        open_items = tuple(OpenItem(key=i.key, label_key=i.label_key) for i in checklist if not i.done)

        clause_rows = await self._bid.current_clauses(session, tenant_id, tender_id)
        clauses = tuple(
            ClauseFact(
                id=c.id,
                clause_ref=c.clause_ref,
                page=c.page_number,
                text=c.requirement_text,
                quote=c.verbatim_quote,
                mandatory=clause_role(
                    ClauseFacts(
                        clause_ref=c.clause_ref,
                        page_number=c.page_number,
                        category=c.category,
                        requirement_text=c.requirement_text,
                        verbatim_quote=c.verbatim_quote,
                        verification_status=c.verification_status,
                    )
                )
                == "mandatory_conditions",
                version_id=c.tender_version_id,
            )
            for c in clause_rows
        )

        decision = await self._bid.latest_decision(session, tenant_id, tender_id)
        supplier: SupplierFact | None = None
        cert_rows: list[Any] = []
        bid = await self._bid.latest_bid_decision(session, tenant_id, tender_id)
        if bid is not None and bid.supplier_id is not None:
            found = await self._bid.get_supplier(session, tenant_id, bid.supplier_id)
            if found is not None:
                cert_rows = list(await self._repository.supplier_certificates(session, tenant_id, found.id))
                screening_row = await SanctionsRepository().latest(session, tenant_id, "supplier", found.id)
                screening = ScreeningRecord.model_validate(screening_row.result) if screening_row else None
                supplier = SupplierFact(
                    id=found.id,
                    name=found.legal_name,
                    sanctions_status=(screening.decision or screening.status) if screening else found.sanctions_screening_status,
                    sanctions_screening_id=screening.id if screening else None,
                    certs_total=len(cert_rows),
                    certs_unverified=sum(1 for c in cert_rows if c.verification_status != "VERIFIED"),
                )
        certs = tuple(
            CertFact(id=c.id, code=c.cert_code, expires_on=c.expires_at)
            for c in cert_rows
            if c.verification_status == "VERIFIED"
        )
        quotes = tuple(
            QuoteFact(id=q.id, basis=q.basis, quote_ref=q.quote_ref)
            for q, _supplier_name in await self._bid.quotes_for_tender(session, tenant_id, tender_id)
        )

        division = tender.sector_code[:2]
        award_rows = list(await self._repository.similar_awards(session, tender.buyer_name, division))
        similar = tuple(AwardFact(id=a.id, notice_ref=a.notice_ref, bidders=a.bidders_count) for a in award_rows)
        signal_country = {s.signal_id: s.country for s in context.signal_countries}
        confirmed = list(await self._repository.confirmed_world_bank_reviews(session, tenant_id))
        # Stored facts only (hashed). The browser's country for each signal shapes bullets and is never hashed.
        confirmed_signals = tuple(sorted((r.id, r.signal_id) for r in confirmed))
        signals = tuple(
            SignalFact(review_id=r.id, signal_id=r.signal_id, country=signal_country[r.signal_id])
            for r in confirmed
            if r.signal_id in signal_country
        )
        first = await self._repository.earliest_version(session, tenant_id, tender_id)
        closing_moved = None
        if first is not None and first.id != version.id and first.closing_at_utc and version.closing_at_utc:
            closing_moved = ClosingMoved(version_id=version.id, original_utc=first.closing_at_utc, current_utc=version.closing_at_utc)
        options = await self._options(session, tenant_id, tender_id)
        wins = self._wins(await self._repository.confirmed_wins(session, tenant_id, tender_id), tender, division)
        registry = context.registry
        coverage = (
            CoverageFact(country=tender.buyer_country.upper(), coverage=registry.coverage, sources=tuple(registry.sources))
            if registry.coverage is not None
            else None
        )

        facts = BriefFacts(
            tender_id=tender_id,
            version_id=version.id,
            version_number=version.version_number,
            closing_on=_closing_date(version),
            decision=decision.decision if decision is not None else None,
            decision_id=decision.id if decision is not None else None,
            open_items=open_items,
            clauses=clauses,
            certs=certs,
            quotes=quotes,
            supplier=supplier,
            buyer_country=tender.buyer_country.upper(),
            similar_award_division=division,
            similar_awards=similar,
            confirmed_signals=confirmed_signals,
            signals=signals,
            closing_moved=closing_moved,
            options=tuple(options),
            wins=wins,
            coverage=coverage,
        )
        bullets = build_swot(facts, today)
        compliance = compliance_matrix(facts, today, row.approved_tender_version_id)

        documents: list[ExecDocumentItem] = []
        citable: dict[str, tuple[str, str, int | None, str | None]] = {}
        for clause in clauses:
            citable[str(clause.id)] = ("CLAUSE", clause.clause_ref, clause.page, clause.quote)
        citable[str(version.id)] = ("DOCUMENT", f"v{version.version_number}", None, None)
        for award in award_rows:
            citable[str(award.id)] = ("AWARD", award.notice_ref, None, None)
        for signal in signals:
            citable[str(signal.review_id)] = ("SIGNAL", signal.signal_id, None, None)
        for option in options:
            citable[str(option.option_id)] = ("OPTION", option.label, None, None)
        for win in wins:
            citable[str(win.id)] = ("OUTCOME", "won", None, None)
        if coverage is not None and coverage.sources:
            citable[f"registry:{coverage.country}"] = ("SOURCE", coverage.country, None, None)
        for quote in quotes:
            citable[str(quote.id)] = ("QUOTE", quote.quote_ref or "quote", None, None)
        if decision is not None:
            citable[str(decision.id)] = ("FACT", f"decision {decision.decision}", None, None)
        if supplier is not None:
            citable[str(supplier.id)] = ("SOURCE", supplier.name, None, None)
        for doc in await self._repository.tender_documents(session, tenant_id, version.id):
            citable[str(doc.id)] = ("DOCUMENT", doc.filename, None, None)
            documents.append(ExecDocumentItem(group="NOTICE", id=str(doc.id), label=doc.filename, status="VERIFIED", date=version.published_at.date().isoformat()))
        for cert in cert_rows:
            citable[str(cert.id)] = ("FACT", cert.cert_code, None, None)
            documents.append(
                ExecDocumentItem(
                    group="CERTIFICATE",
                    id=str(cert.id),
                    label=cert.cert_code,
                    status="VERIFIED" if cert.verification_status == "VERIFIED" else "NEEDS_REVIEW",
                    date=cert.expires_at.isoformat(),
                )
            )
        technical = []
        figures = await self._sector_fields.confirmed_with_sources(session, tenant_id, tender_id)
        for row, name in figures:
            figure = ConfirmedSectorCitation(**SectorFieldItem.model_validate(row).model_dump(), document_name=name)
            technical.append(figure)
            label = f"{figure.value.normalize():f} {figure.unit} · {name}"
            citable[str(figure.id)] = ("SECTOR_FIELD", label, figure.page, figure.verbatim_quote)
        return _Assembly(tender, version, facts, today, bullets, compliance, documents, citable, technical)

    async def _options(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[OptionFact]:
        """Every supply option as the shipping ranking gives it: origin status, rank, landed total, duty. Read-only."""
        listed = await ShippingRequirementsService().list_options(session, tenant_id, tender_id, None)
        facts: list[OptionFact] = []
        for ranked in listed.options:
            duty = sum((Decimal(line.amount) for line in ranked.option.cost_lines if line.kind == "DUTY"), Decimal("0"))
            facts.append(
                OptionFact(
                    option_id=ranked.option.id,
                    label=ranked.option.label,
                    origin_status=ranked.origin_status,
                    rank=ranked.rank,
                    landed=Decimal(ranked.landed_total) if ranked.landed_total is not None else None,
                    currency=ranked.landed_total_currency,
                    duty=duty,
                    door_to_door_days=ranked.door_to_door_days,
                )
            )
        return facts

    def _wins(self, rows: Sequence[tuple[BidOutcome, Tender]], tender: Tender, division: str) -> tuple[WinFact, ...]:
        """Confirmed wins on other tenders for this buyer, or in this CPV division. Buyer matches come first."""
        buyer = tender.buyer_name.lower()
        wins = [
            WinFact(id=outcome.id, buyer_match=other.buyer_name.lower() == buyer)
            for outcome, other in rows
            if other.buyer_name.lower() == buyer or other.sector_code[:2] == division
        ]
        return tuple(sorted(wins, key=lambda w: not w.buyer_match))

    def _digest(self, assembly: _Assembly, row: Any) -> str:
        return input_hash(facts_payload(assembly.facts, row.hidden_bullets, row.added_bullets, assembly.today))

    async def _sync_status(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, row: Any, digest: str, tender_id: UUID
    ) -> bool:
        """An approved brief whose inputs changed needs approval again. Audited; returns True when it flipped."""
        if row.status == "APPROVED" and row.input_hash != digest:
            row.status = "NEEDS_REAPPROVAL"
            await self._record(
                session, tenant_id, actor_id, tender_id, "EXEC_BRIEF_UPDATED", row.id,
                {"action": "NEEDS_REAPPROVAL", "input_hash": digest},
            )
            return True
        return False

    def _effective_status(self, row: Any, digest: str) -> str:
        if row.status == "APPROVED" and row.input_hash != digest:
            return "NEEDS_REAPPROVAL"
        return row.status

    def _response(self, assembly: _Assembly, row: Any, digest: str) -> ExecBriefResponse:
        version = assembly.version
        hidden_keys = {(h["code"], h["ref_id"]) for h in row.hidden_bullets}
        swot = [
            BulletItem(
                id=f"{b['code']}:{b['citation']['ref_id']}",
                quadrant=b["quadrant"],
                code=b["code"],
                params=b["params"],
                citation=CitationItem(**b["citation"]),
                status=b["status"],
            )
            for b in assembly.bullets
            if (b["code"], b["citation"]["ref_id"]) not in hidden_keys
        ]
        return ExecBriefResponse(
            tender_id=assembly.tender.id,
            status=self._effective_status(row, digest),
            input_hash=digest,
            method=METHOD,
            summary=SummaryItem(
                decision=assembly.facts.decision,
                decision_id=assembly.facts.decision_id,
                open_items=[{"key": i.key, "label_key": i.label_key} for i in assembly.facts.open_items],
                closing_utc=version.closing_at_utc,
                buyer_timezone=version.buyer_timezone,
                closing_time_published=version.closing_time_published,
                version_number=version.version_number,
                sanctions_status=assembly.facts.supplier.sanctions_status if assembly.facts.supplier else None,
            ),
            swot=swot,
            hidden=[HiddenItem(**h) for h in row.hidden_bullets],
            added=[AddedItem(**a) for a in row.added_bullets],
            compliance=[
                ComplianceItem(
                    clause_id=r.clause_id,
                    clause_ref=r.clause_ref,
                    page=r.page,
                    requirement=r.requirement,
                    status=r.status,
                    evidence=EvidenceItem(id=str(r.evidence.id), label=r.evidence.code, expires_on=r.evidence.expires_on.isoformat())
                    if r.evidence is not None
                    else None,
                    stale=r.stale,
                )
                for r in assembly.compliance
            ],
            documents=assembly.documents,
            confirmed_sector_fields=assembly.confirmed_sector_fields,
            sign_off=SignOffItem(
                approved_by_name=row.approved_by_name,
                approved_at=row.approved_at,
                document_version_id=row.approved_pdf_document_version_id,
                input_hash=row.input_hash,
            ),
        )

    # ---- PDF document ------------------------------------------------------------------------------------------

    def _brief_document(
        self,
        assembly: _Assembly,
        row: Any,
        lang: str,
        status: str,
        approved_by: str | None = None,
        approved_at: datetime | None = None,
    ) -> BriefDocument:
        tender, version, facts = assembly.tender, assembly.version, assembly.facts
        hidden_keys = {(h["code"], h["ref_id"]) for h in row.hidden_bullets}
        cover = Cover(
            tender_ref=tender.external_ref,
            title=tender.title,
            buyer=tender.buyer_name,
            country=tender.buyer_country,
            closing_utc=version.closing_at_utc,
            buyer_timezone=version.buyer_timezone,
            closing_time_published=version.closing_time_published,
            local_timezone=None,
            decision=facts.decision,
            status=status,
            approved_by=approved_by,
            approved_at=approved_at,
        )
        groups: dict[str, list[RefText]] = {q: [] for q in QUADRANT_ORDER}
        references: dict[str, Reference] = {}

        def cite(ref_id: str, kind: str, label: str, page: int | None, quote: str | None) -> None:
            if ref_id not in references:
                references[ref_id] = Reference(
                    ref=ref_id, kind=_plain_kind(kind), label=label, page=page, quote=quote, source_url=None, sha256=None
                )

        for bullet in assembly.bullets:
            if (bullet["code"], bullet["citation"]["ref_id"]) in hidden_keys:
                continue
            citation = bullet["citation"]
            params = bullet["params"]
            if bullet["code"] == "WEAKNESS_SUPPLIER_NOT_SCREENED":
                params = {**params, "status": SANCTIONS_STATUS_TEXT[lang].get(params["status"], params["status"])}
            text = BULLET_TEXT[bullet["code"]][lang].format(**params)
            groups[bullet["quadrant"]].append(RefText(text=text, ref=citation["ref_id"]))
            cite(citation["ref_id"], citation["kind"], citation["label"], citation["page"], citation["quote"])
        for added in row.added_bullets:
            kind, label, page, quote = assembly.citable[added["citation_ref"]]
            groups[added["quadrant"]].append(RefText(text=added["text"], ref=added["citation_ref"]))
            cite(added["citation_ref"], kind, label, page, quote)

        compliance: list[ComplianceRow] = []
        for row_c in assembly.compliance:
            evidence_ref = None
            if row_c.evidence is not None:
                evidence_ref = str(row_c.evidence.id)
                cite(evidence_ref, "CERT", row_c.evidence.code, None, None)
            compliance.append(
                ComplianceRow(
                    clause_ref=row_c.clause_ref,
                    page=row_c.page,
                    requirement=row_c.requirement,
                    status=row_c.status,
                    evidence_ref=evidence_ref,
                )
            )
        return BriefDocument(
            cover=cover,
            swot=Swot(
                strengths=groups["STRENGTH"],
                weaknesses=groups["WEAKNESS"],
                opportunities=groups["OPPORTUNITY"],
                threats=groups["THREAT"],
            ),
            compliance=compliance,
            charts=[],
            references=list(references.values()),
            language=lang,
        )

    # ---- shared helpers ----------------------------------------------------------------------------------------

    async def _authorize(self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, roles: list[str] | None = None) -> None:
        role = await self._users.get_user_role(session, tenant_id, actor_id)
        if role is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})
        if roles is not None and role not in roles:
            raise HTTPException(status_code=403, detail={"code": "ROLE_NOT_PERMITTED", "required_roles": roles, "actor_role": role})

    async def _cached(self, session: AsyncSession, tenant_id: UUID, idempotency_key: str, endpoint: str, request_hash: str) -> dict[str, Any] | None:
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        return cached["body"] if cached is not None else None

    async def _save_response(
        self, session: AsyncSession, tenant_id: UUID, idempotency_key: str, endpoint: str, request_hash: str, body: dict[str, Any]
    ) -> None:
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=body,
        )

    async def _record(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, action: str, entity_id: UUID, payload: dict[str, Any]
    ) -> None:
        """Audit row for every write, plus the outbox event, in the same transaction."""
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender_id,
                event_type=action,
                payload_json={"entity_type": "EXEC_BRIEF", "entity_id": str(entity_id), **payload},
                status="PENDING",
            )
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action=action,
            entity_type="EXEC_BRIEF",
            entity_id=entity_id,
            payload=payload,
        )
