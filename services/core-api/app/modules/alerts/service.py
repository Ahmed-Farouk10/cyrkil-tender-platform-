"""Service helpers and cursor logic for tenant outbox alerts."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import OutboxEvent
from app.modules.alerts import repository


def format_event_cursor(created_at: datetime, event_id: UUID) -> str:
    """Encode an outbox event's (created_at, id) position as an SSE id string."""
    return f"{created_at.isoformat()}|{event_id}"


def parse_event_cursor(raw: str | None) -> tuple[datetime, UUID] | None:
    """Decode an SSE Last-Event-ID header into a (created_at, id) cursor."""
    if not raw or not raw.strip():
        return None
    if "|" not in raw:
        return None
    ts_part, id_part = raw.strip().split("|", 1)
    try:
        parsed_dt = datetime.fromisoformat(ts_part)
        if parsed_dt.tzinfo is None:
            parsed_dt = parsed_dt.replace(tzinfo=UTC)
        parsed_id = UUID(id_part)
    except ValueError:
        return None
    return (parsed_dt, parsed_id)


def serialize_event(ev: OutboxEvent) -> dict[str, Any]:
    """Serialize an OutboxEvent ORM row for SSE JSON delivery."""
    return {
        "id": str(ev.id),
        "tenant_id": str(ev.tenant_id),
        "tender_id": str(ev.tender_id) if ev.tender_id else None,
        "event_type": ev.event_type,
        "payload_json": ev.payload_json,
        "status": ev.status,
        "scheduled_for_utc": ev.scheduled_for_utc.isoformat() if ev.scheduled_for_utc else None,
        "created_at": ev.created_at.isoformat() if ev.created_at else None,
    }


class AlertsService:
    """Application service coordinating outbox alert queries and SSE cursors."""

    async def list_tender_alerts(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> list[OutboxEvent]:
        return await repository.list_tender_outbox_events(session, tenant_id, tender_id)

    async def list_events_after(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        after: tuple[datetime, UUID] | None = None,
    ) -> list[OutboxEvent]:
        return await repository.list_outbox_events_after(session, tenant_id, after)
