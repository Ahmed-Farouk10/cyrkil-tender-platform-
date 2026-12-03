"""Deterministic rules that keep an imported tender in step with its official notice."""

from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import MarketAwardRecord, OutboxEvent, Tender, TenderVersion
from app.modules.audit.service import AuditService
from app.modules.diff.repository import DiffRepository
from app.modules.diff.service import AddendumIngestRequest, DiffService
from app.modules.items.schemas import MAX_ITEMS, DeliveryPlace, OfficialItem
from app.modules.tenders.refresh_repository import RefreshRepository

# Audit actor of scheduled refreshes: no person made the change.
REFRESH_ACTOR_ID = UUID("00000000-0000-4000-8000-0000000000f5")

_STATUS_BY_KIND = {"CANCELLED": "CANCELLED", "AWARDED": "AWARDED", "ARCHIVED": "CLOSED"}


class DueTenderItem(BaseModel):
    id: UUID
    tenant_id: UUID
    source_portal: str
    external_ref: str


class DueRefreshResponse(BaseModel):
    total: int
    items: list[DueTenderItem]


class ObservedAward(BaseModel):
    """Award facts as published; absent facts stay null."""

    winner_name: str | None = Field(default=None, max_length=2000)
    amount: str | None = Field(default=None, pattern=r"^\d{1,14}(\.\d+)?$")
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    award_date: date | None = None
    notice_ref: str = Field(..., min_length=1, max_length=120)


class ObservedNotice(BaseModel):
    """Facts read from the newest official notice of a procedure."""

    closing_at_utc: AwareDatetime | None = None
    closing_time_published: bool = False
    timezone_published: bool = False
    notice_kind: Literal["INITIAL", "CORRIGENDUM", "CANCELLED", "AWARDED", "ARCHIVED"]
    source_notice_ref: str = Field(..., min_length=1, max_length=120)
    official_url: str = Field(..., pattern=r"^https://", max_length=2000)
    raw_sha256: str = Field(..., pattern=r"^[0-9a-f]{64}$")
    award: ObservedAward | None = None
    items: list[OfficialItem] | None = Field(default=None, max_length=MAX_ITEMS)
    delivery_place: list[DeliveryPlace] | None = Field(default=None, max_length=MAX_ITEMS)


class ObservedRequest(BaseModel):
    tenant_id: UUID
    # null: the lookup failed or found nothing; only the attempt is recorded.
    observed: ObservedNotice | None


class ObservedResponse(BaseModel):
    tender_id: UUID
    action: Literal["NEW_VERSION", "STATUS_CHANGED", "CHECKED", "NOT_OBSERVED"]
    notice_status: str
    version_number: int | None = None


def deadline_changed(current: TenderVersion, observed: ObservedNotice) -> bool:
    """An unread deadline is not a removed one; without a time on both sides only the date is compared."""
    new, old = observed.closing_at_utc, current.closing_at_utc
    if new is None:
        return False
    if old is None:
        return True
    if observed.closing_time_published and current.closing_time_published:
        return new != old
    return new.astimezone(UTC).date() != old.astimezone(UTC).date()


class RefreshService:
    """Apply observed facts: new version, status change, or just the check timestamp."""

    def __init__(self) -> None:
        self._repository = RefreshRepository()
        self._diff = DiffService()
        self._diff_repository = DiffRepository()
        self._audit = AuditService()

    async def list_due(self, session: AsyncSession, limit: int) -> DueRefreshResponse:
        items = [DueTenderItem.model_validate(row) for row in await self._repository.list_due(session, limit)]
        return DueRefreshResponse(total=len(items), items=items)

    async def record_observation(
        self, session: AsyncSession, tender_id: UUID, request: ObservedRequest
    ) -> ObservedResponse:
        tender = await self._repository.lock_tender(session, request.tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        if tender.is_simulated_seed:
            raise HTTPException(status_code=409, detail="The simulated trial seed has no official source to follow.")
        observed = request.observed
        if observed is None:
            await self._repository.stamp(session, tender.id, last_refresh_attempt_at=datetime.now(UTC))
            return await self._finish(session, tender, "NOT_OBSERVED")

        await self._repository.stamp(session, tender.id, last_checked_at=datetime.now(UTC))
        if observed.notice_kind in _STATUS_BY_KIND:
            return await self._apply_status(session, tender, observed)

        current = await self._repository.get_version(session, tender.current_version_id)
        if tender.notice_status != "OPEN" or current is None:
            return await self._finish(session, tender, "CHECKED")
        changed = deadline_changed(current, observed)
        if observed.notice_kind != "CORRIGENDUM" and not changed:
            return await self._finish(session, tender, "CHECKED")
        filename = f"{tender.external_ref}_{observed.source_notice_ref}.html".replace("/", "-")
        if await self._repository.has_notice_document(session, tender.id, filename, observed.raw_sha256):
            return await self._finish(session, tender, "CHECKED")
        return await self._add_version(session, tender, current, observed, changed, filename)

    async def _add_version(
        self,
        session: AsyncSession,
        tender: Tender,
        current: TenderVersion,
        observed: ObservedNotice,
        changed: bool,
        filename: str,
    ) -> ObservedResponse:
        source = observed if changed else current
        if changed:
            before = current.closing_at_utc.astimezone(UTC).isoformat() if current.closing_at_utc else "not published"
            summary = f"Closing deadline changed from {before} to {observed.closing_at_utc.astimezone(UTC).isoformat()}."
        elif observed.closing_at_utc is None:
            summary = "No new closing deadline was read from the notice; check the official text."
        else:
            summary = "Closing deadline unchanged."
        # ingest_addendum commits: the check timestamp, version, audit and outbox land together.
        _, body = await self._diff.ingest_addendum(
            session=session,
            tenant_id=tender.tenant_id,
            actor_id=REFRESH_ACTOR_ID,
            tender_id=tender.id,
            idempotency_key=f"refresh:{observed.source_notice_ref}:{observed.raw_sha256}",
            payload=AddendumIngestRequest(
                addendum_ref=observed.source_notice_ref,
                closing_at_utc=source.closing_at_utc,
                closing_time_published=source.closing_time_published,
                timezone_published=source.timezone_published,
                enquiry_deadline_utc=current.enquiry_deadline_utc,
                bid_validity_days=current.bid_validity_days,
                official_source_url=observed.official_url,
                changes_summary=[f"Official notice {observed.source_notice_ref}.", summary],
                document_filename=filename,
                document_sha256=observed.raw_sha256,
                items=observed.items,
                delivery_place=observed.delivery_place,
            ),
        )
        return ObservedResponse(
            tender_id=tender.id,
            action="NEW_VERSION",
            notice_status=tender.notice_status,
            version_number=body["version_number"],
        )

    async def _apply_status(self, session: AsyncSession, tender: Tender, observed: ObservedNotice) -> ObservedResponse:
        target = _STATUS_BY_KIND[observed.notice_kind]
        # An archived notice says nothing new about a tender already cancelled or awarded.
        changed = tender.notice_status != target and (target != "CLOSED" or tender.notice_status == "OPEN")
        award_changed = observed.notice_kind == "AWARDED" and await self._upsert_award(session, tender, observed.award)
        if changed:
            previous, tender.notice_status = tender.notice_status, target
            tender.version += 1
            await self._diff_repository.cancel_pending_deadline_reminders(session, tender.tenant_id, tender.id)
            await self._emit(session, tender, f"TENDER_NOTICE_{target}", observed, from_status=previous, to_status=target)
        elif award_changed:
            await self._emit(session, tender, "TENDER_AWARD_UPDATED", observed)
        return await self._finish(session, tender, "STATUS_CHANGED" if changed else "CHECKED")

    async def _upsert_award(self, session: AsyncSession, tender: Tender, award: ObservedAward | None) -> bool:
        """Create or correct the award record linked to this tender; return whether anything changed."""
        if award is None:
            return False
        facts = {
            "notice_ref": award.notice_ref,
            "winner_name": award.winner_name,
            "awarded_value": (
                Decimal(award.amount).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP) if award.amount else None
            ),
            "currency": award.currency,
            "awarded_on": award.award_date,
        }
        record = await self._repository.get_award(session, tender.id)
        if record is None:
            session.add(
                MarketAwardRecord(
                    id=uuid4(),
                    tender_id=tender.id,
                    buyer_name=tender.buyer_name,
                    buyer_country=tender.buyer_country,
                    cpv_code=tender.sector_code,
                    title=tender.title,
                    award_status="AWARDED",
                    is_simulated_seed=False,
                    source_dataset=f"{tender.source_portal} official notice",
                    **facts,
                )
            )
            return True
        if all(getattr(record, name) == value for name, value in facts.items()):
            return False
        for name, value in facts.items():
            setattr(record, name, value)
        return True

    async def _emit(
        self, session: AsyncSession, tender: Tender, event: str, observed: ObservedNotice, **extra: str
    ) -> None:
        """Outbox event and hash-chained audit entry in the caller's transaction."""
        payload = {
            "external_ref": tender.external_ref,
            "source_notice_ref": observed.source_notice_ref,
            "official_url": observed.official_url,
            "raw_sha256": observed.raw_sha256,
            "award": observed.award.model_dump(mode="json") if observed.award else None,
            **extra,
        }
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tender.tenant_id,
                tender_id=tender.id,
                event_type=event,
                status="PENDING",
                payload_json=payload,
            )
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tender.tenant_id,
            tender_id=tender.id,
            actor_id=REFRESH_ACTOR_ID,
            action=event,
            entity_type="tender",
            entity_id=tender.id,
            payload=payload,
        )

    async def _finish(self, session: AsyncSession, tender: Tender, action: str) -> ObservedResponse:
        response = ObservedResponse(tender_id=tender.id, action=action, notice_status=tender.notice_status)
        await session.commit()
        return response
