"""FastAPI router for tender outbox alerts and tenant-scoped SSE streaming."""

import asyncio
from collections.abc import AsyncIterator
from datetime import datetime
import json
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import AsyncSessionLocal, get_db_session
from app.modules.alerts.service import (
    AlertsService,
    format_event_cursor,
    parse_event_cursor,
    serialize_event,
)

router = APIRouter(prefix="/api/v1", tags=["alerts"])
_alerts_service = AlertsService()


class OutboxAlertItem(BaseModel):
    """Serialized outbox alert event."""

    id: UUID
    tenant_id: UUID
    tender_id: UUID | None
    event_type: str
    payload_json: dict[str, Any]
    status: str
    scheduled_for_utc: datetime | None
    created_at: datetime


class TenderAlertsResponse(BaseModel):
    """Response envelope for tender outbox alerts."""

    tender_id: UUID
    total: int
    alerts: list[OutboxAlertItem]


@router.get("/tenders/{tender_id}/alerts", response_model=TenderAlertsResponse)
async def list_tender_alerts(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> TenderAlertsResponse:
    """Return all outbox events for a tender ordered by creation time."""
    rows = await _alerts_service.list_tender_alerts(session, x_tenant_id, tender_id)
    alerts = [
        OutboxAlertItem(
            id=row.id,
            tenant_id=row.tenant_id,
            tender_id=row.tender_id,
            event_type=row.event_type,
            payload_json=row.payload_json,
            status=row.status,
            scheduled_for_utc=row.scheduled_for_utc,
            created_at=row.created_at,
        )
        for row in rows
    ]
    return TenderAlertsResponse(tender_id=tender_id, total=len(alerts), alerts=alerts)


@router.get("/alerts/stream")
async def stream_tenant_alerts(
    request: Request,
    once: bool = Query(True, description="Exit after streaming current snapshot events"),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
) -> StreamingResponse:
    """Stream tenant-scoped outbox events as Server-Sent Events (SSE)."""

    async def event_generator() -> AsyncIterator[str]:
        cursor = parse_event_cursor(last_event_id)
        while True:
            async with AsyncSessionLocal() as session:
                rows = await _alerts_service.list_events_after(session, x_tenant_id, cursor)

            for row in rows:
                cursor = (row.created_at, row.id)
                event_id = format_event_cursor(row.created_at, row.id)
                payload = json.dumps(serialize_event(row), default=str)
                yield f"id: {event_id}\ndata: {payload}\n\n"

            if once or await request.is_disconnected():
                break
            await asyncio.sleep(2.0)

    return StreamingResponse(event_generator(), media_type="text/event-stream")
