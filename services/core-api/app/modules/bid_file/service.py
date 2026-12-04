"""Bid file: decision card, RFQs and quotes, quote comparison, enquiry replies and the draft skeleton.

Writes are idempotent and audited. Nothing here sends an RFQ or a reply to anyone: the platform records what a
person did. Quote comparison and the checklist are deterministic; no model output is read.
"""

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import OutboxEvent, Tender, TenderVersion
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.bid_file.repository import BidFileRepository
from app.modules.bid_file.rules import (
    ENVELOPE_LABELS,
    ENVELOPES,
    BidFacts,
    ClauseFacts,
    GuaranteeFacts,
    PackageFileFacts,
    PriceLine,
    QuoteFacts,
    completeness_checklist,
    draft_envelopes,
    rank_quotes,
    split_clauses,
)
from app.modules.bid_file.schemas import (
    AddendumItem,
    BidCardResponse,
    BidDecisionItem,
    BidDecisionRequest,
    BidPackageResponse,
    ChecklistItem,
    ChecklistReasonItem,
    ClauseCardItem,
    CompareQuotesRequest,
    CompareQuotesResponse,
    CreateRfqRequest,
    DeletedItem,
    DraftResponse,
    EnquiryItem,
    EnquiryReplyRequest,
    EnvelopeDraftItem,
    GuaranteeItem,
    GuaranteeRequest,
    PackageFileItem,
    PackageFileRequest,
    PackageRulesItem,
    PackageRulesRequest,
    QuoteItem,
    QuoteListItem,
    RankedQuoteItem,
    RateUsedItem,
    RecordQuoteRequest,
    RfqItem,
)
from app.modules.diff.repository import DiffRepository
from app.modules.diff.rules import reset_sections_for_reapproval
from app.modules.governance.repository import GovernanceRepository
from app.modules.governance.service import SIGNATORY_ROLE
from app.modules.supplier_qualification.repository import QualificationRepository
from app.modules.supplier_qualification.rules import DocumentFacts


def _decision_item(row: Any) -> BidDecisionItem:
    return BidDecisionItem(
        id=row.id,
        decision=row.decision,
        rationale=row.rationale,
        decided_by=row.decided_by,
        decided_at=row.decided_at,
        supplier_id=row.supplier_id,
    )


def _closing_date(version: TenderVersion | None) -> date | None:
    """The closing day in the buyer's time zone, only once the time and the zone are both published."""
    if version is None or version.closing_at_utc is None:
        return None
    if not (version.closing_time_published and version.timezone_published and version.buyer_timezone):
        return None
    try:
        zone = ZoneInfo(version.buyer_timezone)
    except (ZoneInfoNotFoundError, ValueError):
        return None
    return version.closing_at_utc.astimezone(zone).date()


def _guarantee_item(row: Any) -> GuaranteeItem:
    return GuaranteeItem(
        id=row.id,
        kind=row.kind,
        amount=row.amount,
        currency=row.currency,
        issuer=row.issuer,
        expires_on=row.expires_on,
        status=row.status,
        clause_id=row.clause_id,
        recorded_by=row.recorded_by,
        recorded_at=row.recorded_at,
    )


def _file_item(row: Any) -> PackageFileItem:
    return PackageFileItem(
        id=row.id,
        envelope=row.envelope,
        position=row.position,
        file_name=row.file_name,
        file_format=row.file_format,
        needs_signature=row.needs_signature,
        signed_by=row.signed_by,
        signed_on=row.signed_on,
        recorded_by=row.recorded_by,
        recorded_at=row.recorded_at,
    )


def _rules_item(row: Any) -> PackageRulesItem:
    return PackageRulesItem(
        allowed_formats=row.allowed_formats,
        required_order=row.required_order,
        source_clause_id=row.source_clause_id,
        entered_by=row.entered_by,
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
        self._qualification = QualificationRepository()

    async def card(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> BidCardResponse:
        await set_tenant_context(session, tenant_id)
        tender = await self._require_tender(session, tenant_id, tender_id)
        version = await self._repository.get_version(session, tenant_id, tender_id, tender.current_version_id)
        total, unapproved = await self._repository.section_counts(session, tenant_id, tender_id)
        clauses = await self._repository.current_clauses(session, tenant_id, tender_id)
        quotes = await self._repository.quotes_for_tender(session, tenant_id, tender_id)
        latest = await self._repository.latest_decision(session, tenant_id, tender_id)
        unverified = sum(1 for clause in clauses if clause.verification_status != "VERIFIED")
        package = await self._package_facts(session, tenant_id, tender_id, version)
        facts = BidFacts(
            has_closing_deadline=version is not None and version.closing_at_utc is not None,
            sections_total=total,
            sections_unapproved=unapproved,
            clauses_unverified=unverified,
            quotes_recorded=len(quotes),
            has_decision=latest is not None,
            **package,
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
            checklist=[
                ChecklistItem(
                    key=line.key,
                    label_key=line.label_key,
                    done=line.done,
                    reasons=[ChecklistReasonItem(code=r.code, params=r.params) for r in line.reasons],
                )
                for line in completeness_checklist(facts, datetime.now(UTC).date())
            ],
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
        if payload.supplier_id is not None and await self._repository.get_supplier(session, tenant_id, payload.supplier_id) is None:
            raise HTTPException(status_code=404, detail="Supplier not found.")
        row = await self._repository.add_decision(
            session, tenant_id, tender_id, actor_id, payload.decision, payload.rationale, payload.supplier_id
        )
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
                "changes_condition": payload.changes_condition,
            },
        )
        if payload.changes_condition or payload.addendum_version_id is not None:
            await self._flag_condition_change(session, tenant_id, actor_id, tender_id, enquiry.id, enquiry.clause_id)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def _flag_condition_change(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, enquiry_id: UUID, clause_id: UUID
    ) -> None:
        """A reply that changes a condition: audit and outbox event, and the approved sections need re-approval."""
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            "ENQUIRY_REPLY_CHANGES_CONDITION",
            "bid_enquiry",
            enquiry_id,
            {"enquiry_id": str(enquiry_id), "clause_id": str(clause_id)},
        )
        # Same reset an addendum ingest applies (diff.rules): APPROVED and IN_REVIEW sections go back to review.
        diff = DiffRepository()
        sections_with_names = await diff.list_bid_sections_with_reviewers(session, tenant_id, tender_id)
        default_reviewer_id = await diff.get_default_technical_reviewer_id(session, tenant_id)
        reset_sections_for_reapproval([section for section, _name in sections_with_names], default_reviewer_id)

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
        """One draft per envelope from the current clauses. Prices come only from recorded quotes."""
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        clauses = await self._repository.current_clauses(session, tenant_id, tender_id)
        quotes = await self._repository.quotes_for_tender(session, tenant_id, tender_id)
        facts = [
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
        prices = [
            PriceLine(
                supplier_name=name,
                unit_price=quote.unit_price,
                quantity=quote.quantity,
                currency=quote.currency,
                basis=quote.basis,
                quote_ref=quote.quote_ref,
            )
            for quote, name in quotes
        ]
        texts = draft_envelopes(facts, prices)
        return DraftResponse(
            tender_id=tender_id,
            drafts=[EnvelopeDraftItem(envelope=env, label=ENVELOPE_LABELS[env], text=texts[env]) for env in ENVELOPES],
        )

    async def package(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> BidPackageResponse:
        """Read-only. Guarantees, package files and the package rules of the tender."""
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        guarantees = await self._repository.list_guarantees(session, tenant_id, tender_id)
        files = await self._repository.list_package_files(session, tenant_id, tender_id)
        rules = await self._repository.get_package_rules(session, tenant_id, tender_id)
        return BidPackageResponse(
            tender_id=tender_id,
            guarantees=[_guarantee_item(g) for g in guarantees],
            package_files=[_file_item(f) for f in files],
            rules=_rules_item(rules) if rules is not None else None,
        )

    async def create_guarantee(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, idempotency_key: str, payload: GuaranteeRequest
    ) -> GuaranteeItem:
        body = payload.model_dump(mode="json")

        async def write() -> tuple[GuaranteeItem, str, UUID]:
            await self._check_clause(session, tenant_id, tender_id, payload.clause_id)
            row = await self._repository.add_guarantee(
                session, tenant_id, tender_id, {**payload.model_dump(), "recorded_by": actor_id}
            )
            return _guarantee_item(row), "bid_guarantee", row.id

        return await self._package_write(
            session, tenant_id, actor_id, tender_id, f"POST:/api/v1/tenders/{tender_id}/bid-guarantees",
            idempotency_key, body, GuaranteeItem, write,
        )

    async def update_guarantee(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, guarantee_id: UUID,
        idempotency_key: str, payload: GuaranteeRequest,
    ) -> GuaranteeItem:
        body = payload.model_dump(mode="json")

        async def write() -> tuple[GuaranteeItem, str, UUID]:
            row = await self._repository.get_guarantee(session, tenant_id, tender_id, guarantee_id)
            if row is None:
                raise HTTPException(status_code=404, detail="Guarantee not found on this tender.")
            await self._check_clause(session, tenant_id, tender_id, payload.clause_id)
            for name, value in payload.model_dump().items():
                setattr(row, name, value)
            row.recorded_by = actor_id
            row.recorded_at = datetime.now(UTC)
            await session.flush()
            return _guarantee_item(row), "bid_guarantee", row.id

        return await self._package_write(
            session, tenant_id, actor_id, tender_id, f"PUT:/api/v1/tenders/{tender_id}/bid-guarantees/{guarantee_id}",
            idempotency_key, body, GuaranteeItem, write,
        )

    async def delete_guarantee(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, guarantee_id: UUID, idempotency_key: str
    ) -> DeletedItem:
        async def write() -> tuple[DeletedItem, str, UUID]:
            row = await self._repository.get_guarantee(session, tenant_id, tender_id, guarantee_id)
            if row is None:
                raise HTTPException(status_code=404, detail="Guarantee not found on this tender.")
            await session.delete(row)
            await session.flush()
            return DeletedItem(id=guarantee_id), "bid_guarantee", guarantee_id

        return await self._package_write(
            session, tenant_id, actor_id, tender_id, f"DELETE:/api/v1/tenders/{tender_id}/bid-guarantees/{guarantee_id}",
            idempotency_key, {"id": str(guarantee_id)}, DeletedItem, write,
        )

    async def create_package_file(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, idempotency_key: str, payload: PackageFileRequest
    ) -> PackageFileItem:
        async def write() -> tuple[PackageFileItem, str, UUID]:
            row = await self._repository.add_package_file(
                session, tenant_id, tender_id, {**payload.model_dump(), "recorded_by": actor_id}
            )
            return _file_item(row), "bid_package_file", row.id

        return await self._package_write(
            session, tenant_id, actor_id, tender_id, f"POST:/api/v1/tenders/{tender_id}/bid-package-files",
            idempotency_key, payload.model_dump(mode="json"), PackageFileItem, write,
        )

    async def update_package_file(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, file_id: UUID,
        idempotency_key: str, payload: PackageFileRequest,
    ) -> PackageFileItem:
        async def write() -> tuple[PackageFileItem, str, UUID]:
            row = await self._repository.get_package_file(session, tenant_id, tender_id, file_id)
            if row is None:
                raise HTTPException(status_code=404, detail="Package file not found on this tender.")
            for name, value in payload.model_dump().items():
                setattr(row, name, value)
            row.recorded_by = actor_id
            row.recorded_at = datetime.now(UTC)
            await session.flush()
            return _file_item(row), "bid_package_file", row.id

        return await self._package_write(
            session, tenant_id, actor_id, tender_id, f"PUT:/api/v1/tenders/{tender_id}/bid-package-files/{file_id}",
            idempotency_key, payload.model_dump(mode="json"), PackageFileItem, write,
        )

    async def delete_package_file(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, file_id: UUID, idempotency_key: str
    ) -> DeletedItem:
        async def write() -> tuple[DeletedItem, str, UUID]:
            row = await self._repository.get_package_file(session, tenant_id, tender_id, file_id)
            if row is None:
                raise HTTPException(status_code=404, detail="Package file not found on this tender.")
            await session.delete(row)
            await session.flush()
            return DeletedItem(id=file_id), "bid_package_file", file_id

        return await self._package_write(
            session, tenant_id, actor_id, tender_id, f"DELETE:/api/v1/tenders/{tender_id}/bid-package-files/{file_id}",
            idempotency_key, {"id": str(file_id)}, DeletedItem, write,
        )

    async def put_package_rules(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, idempotency_key: str, payload: PackageRulesRequest
    ) -> PackageRulesItem:
        """Upsert the tender's package rules. A person enters them from the tender documents."""

        async def write() -> tuple[PackageRulesItem, str, UUID]:
            await self._check_clause(session, tenant_id, tender_id, payload.source_clause_id)
            row = await self._repository.get_package_rules(session, tenant_id, tender_id)
            values = payload.model_dump()
            if row is None:
                row = await self._repository.add_package_rules(session, tenant_id, tender_id, {**values, "entered_by": actor_id})
            else:
                for name, value in values.items():
                    setattr(row, name, value)
                row.entered_by = actor_id
                await session.flush()
            return _rules_item(row), "bid_package_rules", row.id

        return await self._package_write(
            session, tenant_id, actor_id, tender_id, f"PUT:/api/v1/tenders/{tender_id}/bid-package-rules",
            idempotency_key, payload.model_dump(mode="json"), PackageRulesItem, write,
        )

    async def _package_write(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        endpoint: str,
        idempotency_key: str,
        body: dict[str, Any],
        model: Any,
        write: Any,
    ) -> Any:
        """Idempotent, audited write of the bid package: one audit row and one outbox event in the same transaction."""
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return model.model_validate(cached)

        await self._require_tender(session, tenant_id, tender_id)
        result, entity_type, entity_id = await write()
        await self._record(session, tenant_id, actor_id, tender_id, "BID_PACKAGE_UPDATED", entity_type, entity_id, body)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def _check_clause(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, clause_id: UUID | None) -> None:
        """A clause named by a guarantee or rule must be one of the tender's current clauses."""
        if clause_id is None:
            return
        clauses = await self._repository.current_clauses(session, tenant_id, tender_id)
        if not any(clause.id == clause_id for clause in clauses):
            raise HTTPException(status_code=404, detail="Clause not found on this tender.")

    async def _package_facts(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, version: TenderVersion | None
    ) -> dict[str, Any]:
        """Checklist inputs for the package and the chosen supplier. Only a recorded BID names a supplier."""
        guarantees = await self._repository.list_guarantees(session, tenant_id, tender_id)
        files = await self._repository.list_package_files(session, tenant_id, tender_id)
        rules = await self._repository.get_package_rules(session, tenant_id, tender_id)
        supplier_name: str | None = None
        documents: tuple[DocumentFacts, ...] = ()
        bid = await self._repository.latest_bid_decision(session, tenant_id, tender_id)
        if bid is not None and bid.supplier_id is not None:
            supplier = await self._repository.get_supplier(session, tenant_id, bid.supplier_id)
            if supplier is not None:
                supplier_name = supplier.legal_name
                rows = await self._qualification.list_documents(session, tenant_id, [supplier.id])
                documents = tuple(
                    DocumentFacts(
                        doc_type=d.doc_type,
                        issued_on=d.issued_on,
                        expires_on=d.expires_on,
                        factory_scope=d.factory_scope,
                        product_scope=d.product_scope,
                        verified=d.verified_at is not None,
                    )
                    for d in rows
                )
        return {
            "guarantees": tuple(GuaranteeFacts(kind=g.kind, status=g.status, expires_on=g.expires_on) for g in guarantees),
            "package_files": tuple(
                PackageFileFacts(
                    envelope=f.envelope,
                    position=f.position,
                    file_name=f.file_name,
                    file_format=f.file_format,
                    needs_signature=f.needs_signature,
                    signed_by=f.signed_by,
                    signed_on=f.signed_on,
                )
                for f in files
            ),
            "allowed_formats": tuple(rules.allowed_formats) if rules is not None and rules.allowed_formats else None,
            "required_order": tuple(rules.required_order) if rules is not None and rules.required_order else None,
            "supplier_name": supplier_name,
            "supplier_documents": documents,
            "closing_date": _closing_date(version),
        }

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
