"""Business logic and DTOs for tender search, listing, and live portal import."""

from datetime import UTC, date, datetime
from typing import Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import MarketAwardRecord, OutboxEvent, Tender
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.deadlines.service import reminder_events
from app.modules.diff.repository import DiffRepository
from app.modules.governance.repository import GovernanceRepository
from app.modules.items.schemas import MAX_ITEMS, DeliveryPlace, OfficialItem
from app.modules.tenders.repository import TenderFilters, TenderRepository
from app.modules.tenders.sectors import SECTORS


class TenderClauseItem(BaseModel):
    """Clause summary for the active version of a tender."""

    id: UUID
    clause_ref: str
    page: int
    category: str
    requirement_text: str
    verification_status: str
    # The tender version is the document version that clause citations refer to.
    document_version_id: UUID


class TenderClausesResponse(BaseModel):
    """Response envelope for listing active-version clauses of a tender."""

    tender_id: UUID
    total: int
    items: list[TenderClauseItem]


class TenderClauseSearchHit(BaseModel):
    """Clause summary returned within a tender search hit."""

    id: UUID
    clause_ref: str
    page_number: int
    category: str
    requirement_text: str
    verification_status: str


class TenderSearchItem(BaseModel):
    """Tender search result item."""

    id: UUID
    external_ref: str
    source_portal: str
    title: str
    buyer_name: str
    buyer_country: str
    sector_code: str
    status: str
    is_simulated_seed: bool
    seed_badge: str | None = None
    matching_clauses: list[TenderClauseSearchHit] = Field(default_factory=list)


class TenderSearchResponse(BaseModel):
    """Typed response envelope for tender search."""

    query: str
    total: int
    items: list[TenderSearchItem]


class TenderAwardSummary(BaseModel):
    """Award facts linked to a tender, as published; absent facts stay null."""

    notice_ref: str
    winner_name: str | None = None
    # Decimal string: money never passes through a float.
    awarded_value: str | None = None
    currency: str | None = None
    awarded_on: date | None = None


class TenderSummaryItem(BaseModel):
    """Compact summary item for listing workspace tenders."""

    id: UUID
    external_ref: str
    source_portal: str
    title: str
    buyer_name: str
    buyer_country: str
    sector_code: str
    status: str
    is_simulated_seed: bool
    seed_badge: str | None = None
    closing_at_utc: datetime | None = None
    closing_time_published: bool = False
    buyer_timezone: str | None = None
    notice_status: Literal["OPEN", "CANCELLED", "AWARDED", "CLOSED"] = "OPEN"
    # Last successful check against the official source; null means never checked.
    last_checked_at: datetime | None = None
    award: TenderAwardSummary | None = None
    # Set while the tender is removed from the list.
    archived_at: datetime | None = None


class ArchiveTenderRequest(BaseModel):
    """Why the tender is removed from the list."""

    reason: str | None = Field(default=None, max_length=300)


class TenderArchiveResponse(BaseModel):
    """Archive state of the tender after the call."""

    tender_id: UUID
    archived_at: datetime | None = None


class ReminderLeadDaysRequest(BaseModel):
    """Days before a deadline at which to remind: 1 to 5 distinct values, each 1 to 90."""

    lead_days: list[int] = Field(min_length=1, max_length=5)

    @field_validator("lead_days")
    @classmethod
    def _valid_days(cls, days: list[int]) -> list[int]:
        if any(d < 1 or d > 90 for d in days):
            raise ValueError("each lead day must be between 1 and 90")
        if len(set(days)) != len(days):
            raise ValueError("lead days must be unique")
        return sorted(days, reverse=True)


class ScheduledReminder(BaseModel):
    kind: Literal["CLOSING", "ENQUIRY"]
    scheduled_for_utc: datetime


class RemindersResponse(BaseModel):
    """Reminder lead days of the tender and the reminders still pending for its current version."""

    lead_days: list[int]
    scheduled: list[ScheduledReminder]


def _reminders_response(lead_days: list[int], events: list[OutboxEvent]) -> RemindersResponse:
    scheduled = [
        ScheduledReminder(
            kind="ENQUIRY" if "_ENQUIRY_" in event.event_type else "CLOSING",
            scheduled_for_utc=event.scheduled_for_utc,
        )
        for event in sorted(events, key=lambda e: e.scheduled_for_utc or datetime.max.replace(tzinfo=UTC))
        if event.scheduled_for_utc is not None
    ]
    return RemindersResponse(lead_days=list(lead_days), scheduled=scheduled)


class TenderDetailResponse(TenderSummaryItem):
    """One tender with the official links of its notice."""

    official_source_url: str | None = None
    delivery_place: list[DeliveryPlace] | None = None
    award_notice_url: str | None = None


class TenderListResponse(BaseModel):
    """Response envelope for listing all workspace tenders."""

    total: int
    items: list[TenderSummaryItem]


class ImportClauseInput(BaseModel):
    """Clause extracted from a live portal notice."""

    clause_ref: str = Field(..., min_length=1)
    page_number: int = Field(default=1, ge=1)
    category: str = Field(default="TECHNICAL", min_length=1)
    requirement_text: str = Field(..., min_length=1)
    verbatim_quote: str = Field(..., min_length=1)
    verification_status: Literal["VERIFIED", "NEEDS_REVIEW"] = "NEEDS_REVIEW"


class ImportLiveTenderRequest(BaseModel):
    """Payload to import a live EU TED or BOAMP notice into Neon."""

    external_ref: str = Field(..., min_length=1, max_length=120)
    source_portal: str = Field(..., min_length=1, max_length=64)
    title: str = Field(..., min_length=1)
    description: str = ""
    buyer_name: str = Field(..., min_length=1)
    buyer_country: str = Field(..., min_length=2, max_length=8)
    sector_code: str = "UNCLASSIFIED"
    hs_code: str | None = None
    hs_verification_status: Literal["VERIFIED", "NEEDS_REVIEW"] = "NEEDS_REVIEW"
    closing_at_utc: datetime | None = None
    buyer_timezone: str | None = None
    closing_time_published: bool = False
    timezone_published: bool = False
    official_source_url: str = Field(..., min_length=1)
    clauses: list[ImportClauseInput] = Field(default_factory=list)
    items: list[OfficialItem] = Field(default_factory=list, max_length=MAX_ITEMS)
    delivery_place: list[DeliveryPlace] | None = Field(default=None, max_length=MAX_ITEMS)


class ImportLiveTenderResponse(BaseModel):
    """Result of importing a live portal notice."""

    tender_id: UUID
    external_ref: str
    created: bool
    clauses_imported: int
    is_simulated_seed: bool = False
    # The record already existed: the caller should refresh it from the official source.
    already_imported: bool = False


def _summary_fields(
    tender: Tender,
    closing_at_utc: datetime | None,
    closing_time_published: bool,
    buyer_timezone: str | None,
    _source_url: str | None,
    award: MarketAwardRecord | None,
) -> dict[str, object]:
    return {
        "id": tender.id,
        "external_ref": tender.external_ref,
        "source_portal": tender.source_portal,
        "title": tender.title,
        "buyer_name": tender.buyer_name,
        "buyer_country": tender.buyer_country,
        "sector_code": tender.sector_code,
        "status": tender.status,
        "is_simulated_seed": tender.is_simulated_seed,
        "seed_badge": tender.seed_badge,
        "closing_at_utc": closing_at_utc,
        "closing_time_published": closing_time_published,
        "buyer_timezone": buyer_timezone,
        "notice_status": tender.notice_status,
        "last_checked_at": tender.last_checked_at,
        "archived_at": tender.archived_at,
        "award": None
        if award is None
        else TenderAwardSummary(
            notice_ref=award.notice_ref,
            winner_name=award.winner_name,
            awarded_value=None if award.awarded_value is None else str(award.awarded_value),
            currency=award.currency,
            awarded_on=award.awarded_on,
        ),
    }


def build_filters(
    sector: str | None = None,
    country: str | None = None,
    buyer: str | None = None,
    open_only: bool = False,
) -> TenderFilters:
    """Validate the filter query parameters; `country` is one ISO2 code or a comma-separated list."""
    sector = (sector or "").strip() or None
    if sector and sector not in SECTORS:
        raise HTTPException(status_code=422, detail="Unknown sector.")
    codes = tuple(c.strip().upper() for c in (country or "").split(",") if c.strip() and c.strip().upper() != "ALL")
    if any(len(c) != 2 or not c.isalpha() for c in codes):
        raise HTTPException(status_code=422, detail="'country' takes ISO 3166 two-letter codes.")
    return TenderFilters(sector=sector, countries=codes, buyer=(buyer or "").strip() or None, open_only=open_only)


class TenderService:
    """Service layer validating inputs and delegating to TenderRepository."""

    def __init__(
        self,
        repository: TenderRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
    ) -> None:
        self._repository = repository or TenderRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()
        self._diff = DiffRepository()

    async def search_tenders(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        query: str,
        limit: int = 20,
        filters: TenderFilters = TenderFilters(),
    ) -> TenderSearchResponse:
        """Validate search query and return matching tenders for the tenant."""
        clean_query = query.strip()
        if len(clean_query) < 2:
            raise HTTPException(
                status_code=422,
                detail="Search query 'q' must be at least 2 non-whitespace characters.",
            )

        safe_limit = max(1, min(limit, 100))
        rows = await self._repository.search_tenders(
            session=session,
            tenant_id=tenant_id,
            query=clean_query,
            limit=safe_limit,
            filters=filters,
        )
        items = [TenderSearchItem.model_validate(row) for row in rows]
        return TenderSearchResponse(query=clean_query, total=len(items), items=items)

    async def list_tenders(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        limit: int = 50,
        archived: bool = False,
        filters: TenderFilters = TenderFilters(),
    ) -> TenderListResponse:
        """List the tenant's tenders; `archived` lists only the removed ones."""
        rows = await self._repository.list_tenders(
            session=session,
            tenant_id=tenant_id,
            limit=max(1, min(limit, 100)),
            archived=archived,
            filters=filters,
        )
        items = [TenderSummaryItem(**_summary_fields(*row)) for row in rows]
        return TenderListResponse(total=len(items), items=items)

    async def get_tender(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> TenderDetailResponse:
        """One tender of the tenant, with its notice status, award and official links."""
        rows = await self._repository.list_tenders(
            session=session, tenant_id=tenant_id, limit=1, tender_id=tender_id
        )
        if not rows:
            raise HTTPException(status_code=404, detail="Tender not found.")
        tender, source_url = rows[0][0], rows[0][4]
        award_url = (
            await self._repository.get_award_notice_url(session, tender.id)
            if tender.notice_status == "AWARDED"
            else None
        )
        return TenderDetailResponse(
            **_summary_fields(*rows[0]),
            official_source_url=source_url,
            award_notice_url=award_url,
            delivery_place=await self._repository.get_delivery_place(session, rows[0][0]),
        )

    async def get_reminders(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> RemindersResponse:
        tender = await self._repository.get_tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        pending = await self._repository.list_pending_reminders(session, tenant_id, tender_id)
        return _reminders_response(tender.reminder_lead_days, pending)

    async def set_reminders(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        lead_days: list[int],
    ) -> RemindersResponse:
        """Replace the lead days and the pending reminders of the current version; any user of the tenant may."""
        await set_tenant_context(session, tenant_id)
        endpoint = f"PUT:/api/v1/tenders/{tender_id}/reminders"
        request_hash = self._idempotency.compute_request_hash({"lead_days": lead_days})

        # Authorize before returning a replay: cached responses are not keyed by actor.
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})
        tender = await self._repository.lock_tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        if cached is not None:
            return RemindersResponse.model_validate(cached["body"])

        version = await self._repository.get_current_version(session, tender)
        tender.reminder_lead_days = lead_days
        cancelled = await self._diff.cancel_pending_deadline_reminders(session, tenant_id, tender_id)
        events = reminder_events(tender, version, lead_days, datetime.now(UTC)) if version is not None else []
        session.add_all(events)
        details = {"lead_days": lead_days, "cancelled": cancelled, "scheduled": len(events)}
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender_id,
                event_type="REMINDERS_UPDATED",
                status="PENDING",
                payload_json=details,
            )
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action="REMINDERS_UPDATED",
            entity_type="tender",
            entity_id=tender_id,
            payload=details,
        )

        result = _reminders_response(lead_days, events)
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=result.model_dump(mode="json"),
        )
        await session.commit()
        return result

    async def set_archived(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        *,
        archive: bool,
        reason: str | None = None,
    ) -> TenderArchiveResponse:
        """Remove a tender from the list or restore it; any user of the tenant may do either."""
        await set_tenant_context(session, tenant_id)
        endpoint = f"POST:/api/v1/tenders/{tender_id}/{'archive' if archive else 'restore'}"
        reason = (reason or "").strip() or None
        request_hash = self._idempotency.compute_request_hash({"reason": reason})

        # Authorize before returning a replay: cached responses are not keyed by actor.
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})
        tender = await self._repository.lock_tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        if cached is not None:
            return TenderArchiveResponse.model_validate(cached["body"])

        archived_at = tender.archived_at
        if archive != (archived_at is not None):
            archived_at = datetime.now(UTC) if archive else None
            await self._repository.set_archived(session, tender_id, archived_at, actor_id if archive else None)
            event = "TENDER_ARCHIVED" if archive else "TENDER_RESTORED"
            details = {"reason": reason} if archive else {}
            session.add(
                OutboxEvent(
                    id=uuid4(),
                    tenant_id=tenant_id,
                    tender_id=tender_id,
                    event_type=event,
                    status="PENDING",
                    payload_json=details,
                )
            )
            await self._audit.append_audit_event(
                session=session,
                tenant_id=tenant_id,
                tender_id=tender_id,
                actor_id=actor_id,
                action=event,
                entity_type="tender",
                entity_id=tender_id,
                payload=details,
            )

        result = TenderArchiveResponse(tender_id=tender_id, archived_at=archived_at)
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=result.model_dump(mode="json"),
        )
        await session.commit()
        return result

    async def list_clauses(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> TenderClausesResponse:
        """List active-version clauses for the given tender."""
        clauses = await self._repository.list_active_clauses(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
        )
        if clauses is None:
            raise HTTPException(status_code=404, detail="Tender not found.")

        items: list[TenderClauseItem] = []
        for clause in clauses:
            clean_text = " ".join(clause.requirement_text.split())
            short_text = clean_text if len(clean_text) <= 240 else clean_text[:237].rstrip() + "…"
            items.append(
                TenderClauseItem(
                    id=clause.id,
                    document_version_id=clause.tender_version_id,
                    clause_ref=clause.clause_ref,
                    page=clause.page_number,
                    category=clause.category,
                    requirement_text=short_text,
                    verification_status=clause.verification_status,
                )
            )
        return TenderClausesResponse(tender_id=tender_id, total=len(items), items=items)

    async def import_live_tender(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        payload: ImportLiveTenderRequest,
    ) -> ImportLiveTenderResponse:
        """Import a live EU TED or BOAMP notice idempotently."""
        tender, created, clauses_imported = await self._repository.import_live_tender(
            session=session,
            tenant_id=tenant_id,
            actor_id=actor_id,
            external_ref=payload.external_ref.strip(),
            source_portal=payload.source_portal.strip(),
            title=payload.title.strip(),
            description=payload.description.strip(),
            buyer_name=payload.buyer_name.strip(),
            buyer_country=payload.buyer_country.strip(),
            sector_code=payload.sector_code.strip() or "UNCLASSIFIED",
            hs_code=payload.hs_code.strip() if payload.hs_code else None,
            hs_verification_status=payload.hs_verification_status,
            closing_at_utc=payload.closing_at_utc,
            buyer_timezone=payload.buyer_timezone,
            closing_time_published=payload.closing_time_published,
            timezone_published=payload.timezone_published,
            official_source_url=payload.official_source_url.strip(),
            clauses=[c.model_dump() for c in payload.clauses],
            items=payload.items,
            delivery_place=payload.delivery_place or [],
        )
        return ImportLiveTenderResponse(
            tender_id=tender.id,
            external_ref=tender.external_ref,
            created=created,
            clauses_imported=clauses_imported,
            is_simulated_seed=tender.is_simulated_seed,
            already_imported=not created,
        )

    async def import_live_tender_idempotent(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        payload: ImportLiveTenderRequest,
    ) -> ImportLiveTenderResponse:
        """Replay the stored response for a repeated Idempotency-Key (AGENTS.md rule 12)."""
        endpoint = "POST /api/v1/tenders/import"
        request_hash = self._idempotency.compute_request_hash(payload.model_dump(mode="json"))
        await set_tenant_context(session, tenant_id)
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        if cached is not None:
            return ImportLiveTenderResponse.model_validate(cached["body"])

        result = await self.import_live_tender(
            session=session,
            tenant_id=tenant_id,
            actor_id=actor_id,
            payload=payload,
        )
        await set_tenant_context(session, tenant_id)
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=result.model_dump(mode="json"),
        )
        await session.commit()
        return result
