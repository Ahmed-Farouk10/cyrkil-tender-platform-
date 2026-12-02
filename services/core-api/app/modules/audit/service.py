"""Business logic and cryptographic hash-chain verification for audit_log."""

from datetime import UTC, datetime, timedelta
import hashlib
import json
from typing import Any
from uuid import UUID, uuid4

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import AuditLog
from app.db.rls import set_tenant_context
from app.modules.audit.repository import AuditRepository


def compute_audit_hash(
    prev_hash: str,
    tenant_id: UUID,
    actor_id: UUID,
    action: str,
    entity_type: str,
    entity_id: UUID,
    payload: dict[str, Any],
    created_at_iso: str,
) -> str:
    """Compute SHA-256 hash matching trial_seed.py canonical pipe-joined format."""
    canonical_payload = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    raw = "|".join(
        [
            prev_hash,
            str(tenant_id),
            str(actor_id),
            action,
            entity_type,
            str(entity_id),
            canonical_payload,
            created_at_iso,
        ]
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class AuditLogItem(BaseModel):
    """Serialized audit log record."""

    id: UUID
    tenant_id: UUID
    tender_id: UUID | None
    actor_id: UUID
    action: str
    entity_type: str
    entity_id: UUID
    payload_json: dict[str, Any]
    prev_hash: str
    record_hash: str
    created_at: datetime


class AuditLogListResponse(BaseModel):
    """Response envelope for tender audit log listing."""

    tender_id: UUID
    total: int
    events: list[AuditLogItem]


class AuditVerifyResponse(BaseModel):
    """Response envelope for cryptographic audit chain verification."""

    tender_id: UUID
    valid: bool
    event_count: int
    latest_hash: str


class AuditService:
    """Service layer for appending and verifying hash-chained audit events."""

    def __init__(self, repository: AuditRepository | None = None) -> None:
        self._repository = repository or AuditRepository()

    async def append_audit_event(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID | None,
        actor_id: UUID,
        action: str,
        entity_type: str,
        entity_id: UUID,
        payload: dict[str, Any],
    ) -> AuditLog:
        """Append a hash-chained AuditLog entry in the active transaction."""
        await set_tenant_context(session, tenant_id)
        prev_hash, tip_created_at = await self._repository.get_chain_tip(session, tenant_id, tender_id)
        now_utc = datetime.now(UTC)
        # Chain order is read back by created_at; keep it strictly increasing even when the clock
        # does not advance between two appends (Windows ticks every ~15.6 ms).
        if tip_created_at is not None and now_utc <= tip_created_at:
            now_utc = tip_created_at + timedelta(microseconds=1)
        created_at_iso = now_utc.isoformat()
        record_hash = compute_audit_hash(
            prev_hash=prev_hash,
            tenant_id=tenant_id,
            actor_id=actor_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            payload=payload,
            created_at_iso=created_at_iso,
        )
        entry = AuditLog(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            payload_json=payload,
            prev_hash=prev_hash,
            record_hash=record_hash,
            created_at=now_utc,
        )
        return await self._repository.create_log(session, entry)

    async def list_audit_events(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> AuditLogListResponse:
        """Return all audit events for a tender, newest first."""
        rows = await self._repository.list_by_tender(session, tenant_id, tender_id, ascending=False)
        events = [
            AuditLogItem(
                id=row.id,
                tenant_id=row.tenant_id,
                tender_id=row.tender_id,
                actor_id=row.actor_id,
                action=row.action,
                entity_type=row.entity_type,
                entity_id=row.entity_id,
                payload_json=row.payload_json,
                prev_hash=row.prev_hash,
                record_hash=row.record_hash,
                created_at=row.created_at,
            )
            for row in rows
        ]
        return AuditLogListResponse(tender_id=tender_id, total=len(events), events=events)

    async def verify_chain(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> AuditVerifyResponse:
        """Recompute every record_hash from GENESIS to verify tamper-evidence."""
        rows = await self._repository.list_by_tender(session, tenant_id, tender_id, ascending=True)
        expected_prev = "GENESIS"
        valid = True

        for row in rows:
            created_at_utc = row.created_at.astimezone(UTC) if row.created_at.tzinfo else row.created_at.replace(tzinfo=UTC)
            recomputed = compute_audit_hash(
                prev_hash=expected_prev,
                tenant_id=row.tenant_id,
                actor_id=row.actor_id,
                action=row.action,
                entity_type=row.entity_type,
                entity_id=row.entity_id,
                payload=row.payload_json,
                created_at_iso=created_at_utc.isoformat(),
            )
            if row.prev_hash != expected_prev or recomputed != row.record_hash:
                valid = False
            expected_prev = row.record_hash

        return AuditVerifyResponse(
            tender_id=tender_id,
            valid=valid,
            event_count=len(rows),
            latest_hash=expected_prev,
        )
