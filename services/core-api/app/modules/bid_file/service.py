"""Bid file: decision card, RFQs and quotes, quote comparison, enquiry replies and the draft skeleton.

Writes are idempotent and audited. Nothing here sends an RFQ or a reply to anyone: the platform records what a
person did. Quote comparison and the checklist are deterministic; no model output is read.
"""

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import OutboxEvent, Tender
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.bid_file.repository import BidFileRepository
from app.modules.bid_file.rules import (
    BidFacts,
    ClauseFacts,
    QuoteFacts,
    SkeletonClause,
    completeness_checklist,
    draft_skeleton,
    rank_quotes,
    split_clauses,
)
from app.modules.bid_file.schemas import (
    AddendumItem,
    BidCardResponse,
    BidDecisionItem,
    BidDecisionRequest,
    ChecklistItem,
    ClauseCardItem,
    CompareQuotesRequest,
    CompareQuotesResponse,
    CreateRfqRequest,
    DraftResponse,
    EnquiryItem,
    EnquiryReplyRequest,
    QuoteItem,
    QuoteListItem,
    RankedQuoteItem,
    RateUsedItem,
    RecordQuoteRequest,
    RfqItem,
)
from app.modules.governance.repository import GovernanceRepository
from app.modules.governance.service import SIGNATORY_ROLE


def _decision_item(row: Any) -> BidDecisionItem:
    return BidDecisionItem(
        id=row.id,
        decision=row.decision,
        rationale=row.rationale,
        decided_by=row.decided_by,
        decided_at=row.decided_at,
    )


def _quote_item(row: Any) -> QuoteItem:
    return QuoteItem(
        id=row.id,
        rfq_id=row.rfq_id,
        unit_price=row.unit_price,
        quantity=row.quantity,
        currency=row.currency,
        incoterm=row.incoterm,
        valid_until=row.valid_until,
        received_at=row.received_at,
        basis=row.basis,
        quote_ref=row.quote_ref,
    )


def _clause_items(clauses: tuple[ClauseFacts, ...]) -> list[ClauseCardItem]:
    return [
        ClauseCardItem(clause_ref=c.clause_ref, page=c.page_number, text=c.requirement_text, verification_status=c.verification_status)
        for c in clauses
    ]


def _note(rank: int | None, expired: bool, rate_missing: bool, currency: str) -> str:
    if rank is not None:
        return f"Rank {rank} by goods value"
    if expired:
        return "Validity has passed: not ranked"
    if rate_missing:
        return f"No rate entered for {currency}: not ranked"
    return "Not ranked"


class BidFileService:
    def __init__(
        self,
        repository: BidFileRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
    ) -> None:
        self._repository = repository or BidFileRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()

    async def card(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> BidCardResponse:
        await set_tenant_context(session, tenant_id)
        tender = await self._require_tender(session, tenant_id, tender_id)
        version = await self._repository.get_version(session, tenant_id, tender_id, tender.current_version_id)
        total, unapproved = await self._repository.section_counts(session, tenant_id, tender_id)
        clauses = await self._repository.current_clauses(session, tenant_id, tender_id)
        quotes = await self._repository.quotes_for_tender(session, tenant_id, tender_id)
        latest = await self._repository.latest_decision(session, tenant_id, tender_id)
        unverified = sum(1 for clause in clauses if clause.verification_status != "VERIFIED")
        facts = BidFacts(
            has_closing_deadline=version is not None and version.closing_at_utc is not None,
            sections_total=total,
            sections_unapproved=unapproved,
            clauses_unverified=unverified,
            quotes_recorded=len(quotes),
            has_decision=latest is not None,
        )
        split = split_clauses(
            [
                ClauseFacts(
                    clause_ref=c.clause_ref,
                    page_number=c.page_number,
                    category=c.category,
                    requirement_text=c.requirement_text,
                    verbatim_quote=c.verbatim_quote,
                    verification_status=c.verification_status,
                )
                for c in clauses
            ]
        )
        return BidCardResponse(
            tender_id=tender_id,
            latest_decision=_decision_item(latest) if latest is not None else None,
            decision_required=latest is None,
            checklist=[ChecklistItem(key=line.key, label=line.label, done=line.done) for line in completeness_checklist(facts)],
            sections_total=total,
            sections_unapproved=unapproved,
            clauses_unverified=unverified,
            quotes_recorded=len(quotes),
            mandatory_conditions=_clause_items(split.mandatory_conditions),
            other_requirements=_clause_items(split.other_requirements),
            evaluation_criteria=_clause_items(split.evaluation_criteria),
            required_forms=_clause_items(split.required_forms),
        )

    async def record_decision(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: BidDecisionRequest,
    ) -> BidDecisionItem:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/bid-decision"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id, [SIGNATORY_ROLE])
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return BidDecisionItem.model_validate(cached)

        await self._require_tender(session, tenant_id, tender_id)
        row = await self._repository.add_decision(session, tenant_id, tender_id, actor_id, payload.decision, payload.rationale)
        result = _decision_item(row)
        await self._record(session, tenant_id, actor_id, tender_id, "BID_DECISION_RECORDED", "tender", tender_id, body)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def create_rfq(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: CreateRfqRequest,
    ) -> RfqItem:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/rfqs"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return RfqItem.model_validate(cached)

        await self._require_tender(session, tenant_id, tender_id)
        supplier = await self._repository.get_supplier(session, tenant_id, payload.supplier_id)
        if supplier is None:
            raise HTTPException(status_code=404, detail="Supplier not found.")
        if await self._repository.find_rfq(session, tenant_id, tender_id, supplier.id) is not None:
            raise HTTPException(status_code=409, detail="An RFQ already exists for this supplier on this tender.")
        row = await self._repository.add_rfq(session, tenant_id, tender_id, supplier.id, actor_id)
        result = RfqItem(
            id=row.id,
            tender_id=tender_id,
            supplier_id=supplier.id,
            legal_name=supplier.legal_name,
            created_at=row.created_at or datetime.now(UTC),
        )
        await self._record(session, tenant_id, actor_id, tender_id, "RFQ_PREPARED", "supplier", supplier.id, {"rfq_id": str(row.id)})
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def list_rfqs(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[RfqItem]:
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        rows = await self._repository.list_rfqs(session, tenant_id, tender_id)
        return [
            RfqItem(id=rfq.id, tender_id=rfq.tender_id, supplier_id=rfq.supplier_id, legal_name=name, created_at=rfq.created_at)
            for rfq, name in rows
        ]

    async def record_quote(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: RecordQuoteRequest,
    ) -> QuoteItem:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/quotes"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return QuoteItem.model_validate(cached)

        rfq = await self._repository.get_rfq(session, tenant_id, payload.rfq_id)
        if rfq is None or rfq.tender_id != tender_id:
            raise HTTPException(status_code=404, detail="RFQ not found on this tender.")
        row = await self._repository.add_quote(
            session,
            tenant_id,
            {
                "rfq_id": rfq.id,
                "unit_price": payload.unit_price,
                "quantity": payload.quantity,
                "currency": payload.currency,
                "incoterm": payload.incoterm,
                "valid_until": payload.valid_until,
                "basis": payload.basis,
                "quote_ref": payload.quote_ref,
            },
        )
        result = _quote_item(row)
        await self._record(session, tenant_id, actor_id, tender_id, "SUPPLIER_QUOTE_RECORDED", "rfq", rfq.id, {"quote_id": str(row.id)})
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def compare_quotes(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, payload: CompareQuotesRequest
    ) -> CompareQuotesResponse:
        """Read-only. Ranks by goods value at the user's rates; nothing is written and no model is used."""
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        rows = await self._repository.quotes_for_tender(session, tenant_id, tender_id)
        rates: dict[str, Decimal] = {**payload.rates_to_base, payload.base_currency: Decimal("1")}
        rates_used = [RateUsedItem(currency=payload.base_currency, rate_to_base=Decimal("1"), source="BASE")] + [
            RateUsedItem(currency=currency, rate_to_base=rate, source="USER_ENTERED")
            for currency, rate in sorted(payload.rates_to_base.items())
        ]
        facts = [
            QuoteFacts(
                quote_id=str(quote.id),
                currency=quote.currency,
                unit_price=quote.unit_price,
                quantity=quote.quantity,
                valid_until=quote.valid_until,
            )
            for quote, _ in rows
        ]
        ranked = {r.quote_id: r for r in rank_quotes(facts, rates, datetime.now(UTC).date())}
        items = [
            RankedQuoteItem(
                quote_id=quote.id,
                legal_name=name,
                currency=quote.currency,
                basis=quote.basis,
                goods_value_base=ranked[str(quote.id)].goods_value_base,
                expired=ranked[str(quote.id)].expired,
                rank=ranked[str(quote.id)].rank,
                note=_note(
                    ranked[str(quote.id)].rank,
                    ranked[str(quote.id)].expired,
                    quote.currency not in rates,
                    quote.currency,
                ),
            )
            for quote, name in rows
        ]
        items.sort(key=lambda item: (item.rank is None, item.rank or 0, str(item.quote_id)))
        return CompareQuotesResponse(
            tender_id=tender_id, base_currency=payload.base_currency, rates_used=rates_used, quotes=items
        )

    async def list_quotes(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[QuoteListItem]:
        """Read-only. Every quote recorded on the tender, newest first."""
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        rows = await self._repository.quotes_for_tender(session, tenant_id, tender_id)
        newest_first = sorted(rows, key=lambda row: (row[0].received_at, str(row[0].id)), reverse=True)
        return [
            QuoteListItem(**_quote_item(quote).model_dump(), supplier_name=name) for quote, name in newest_first
        ]

    async def reply_to_enquiry(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        enquiry_id: UUID,
        idempotency_key: str,
        payload: EnquiryReplyRequest,
    ) -> EnquiryItem:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/enquiries/{enquiry_id}/reply"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return EnquiryItem.model_validate(cached)

        await self._require_tender(session, tenant_id, tender_id)
        enquiry = await self._repository.get_enquiry(session, tenant_id, enquiry_id)
        if enquiry is None or enquiry.tender_id != tender_id:
            raise HTTPException(status_code=404, detail="Enquiry not found on this tender.")
        if payload.addendum_version_id is not None:
            version = await self._repository.get_version(session, tenant_id, tender_id, payload.addendum_version_id)
            if version is None:
                raise HTTPException(status_code=404, detail="Addendum version not found on this tender.")
        enquiry.official_reply = payload.official_reply
        enquiry.status = "ANSWERED"
        enquiry.addendum_version_id = payload.addendum_version_id
        enquiry.reply_recorded_at = datetime.now(UTC)
        await session.flush()
        result = EnquiryItem.model_validate(enquiry)
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            "ENQUIRY_REPLY_RECEIVED",
            "bid_enquiry",
            enquiry.id,
            {
                "enquiry_id": str(enquiry.id),
                "clause_id": str(enquiry.clause_id),
                "addendum_version_id": str(payload.addendum_version_id) if payload.addendum_version_id else None,
            },
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def list_addenda(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[AddendumItem]:
        """Read-only. Addendum versions of the tender, oldest first, with their reference and change summary."""
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        rows = await self._repository.addenda(session, tenant_id, tender_id)
        return [
            AddendumItem(
                version_id=version.id,
                version_number=version.version_number,
                addendum_ref=payload.get("addendum_ref"),
                published_at=version.published_at,
                change_summary=[str(line) for line in payload.get("changes_summary") or []],
            )
            for version, payload in rows
        ]

    async def draft(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> DraftResponse:
        """Skeleton of the response, built from the current clauses with each clause's verbatim quote."""
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        clauses = await self._repository.current_clauses(session, tenant_id, tender_id)
        skeleton = [
            SkeletonClause(
                clause_ref=c.clause_ref,
                page_number=c.page_number,
                category=c.category,
                requirement_text=c.requirement_text,
                verbatim_quote=c.verbatim_quote,
            )
            for c in clauses
        ]
        return DraftResponse(tender_id=tender_id, text=draft_skeleton(skeleton))

    async def _require_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender:
        tender = await self._repository.get_tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        return tender

    async def _authorize(self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, roles: list[str] | None = None) -> None:
        """Known user first; for a decision, the stored role must be one of `roles`. Runs before any replay."""
        role = await self._users.get_user_role(session, tenant_id, actor_id)
        if role is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})
        if roles is not None and role not in roles:
            raise HTTPException(status_code=403, detail={"code": "ROLE_NOT_PERMITTED", "required_roles": roles, "actor_role": role})

    async def _cached(
        self, session: AsyncSession, tenant_id: UUID, idempotency_key: str, endpoint: str, request_hash: str
    ) -> dict[str, Any] | None:
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        return cached["body"] if cached is not None else None

    async def _save_response(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        idempotency_key: str,
        endpoint: str,
        request_hash: str,
        body: dict[str, Any],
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
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        action: str,
        entity_type: str,
        entity_id: UUID,
        payload: dict[str, Any],
    ) -> None:
        """Audit row for every write, plus the outbox event that lets alerts and re-alerts react to it."""
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender_id,
                event_type=action,
                payload_json={"entity_type": entity_type, "entity_id": str(entity_id), **payload},
                status="PENDING",
            )
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            payload=payload,
        )
