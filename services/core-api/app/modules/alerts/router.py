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
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import OutboxEvent
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal, get_db_session

router = APIRouter(prefix="/api/v1", tags=["alerts"])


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


def _serialize_event(ev: OutboxEvent) -> dict[str, Any]:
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


@router.get("/tenders/{tender_id}/alerts", response_model=TenderAlertsResponse)
async def list_tender_alerts(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> TenderAlertsResponse:
    """Return all outbox events for a tender ordered by creation time."""
    await set_tenant_context(session, x_tenant_id)
    stmt = (
        select(OutboxEvent)
        .where(
            OutboxEvent.tenant_id == x_tenant_id,
            OutboxEvent.tender_id == tender_id,
        )
        .order_by(OutboxEvent.created_at.asc(), OutboxEvent.id.asc())
    )
    rows = (await session.execute(stmt)).scalars().all()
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
) -> StreamingResponse:
    """Stream tenant-scoped outbox events as Server-Sent Events (SSE)."""

    async def event_generator() -> AsyncIterator[str]:
        seen_ids: set[UUID] = set()
        while True:
            async with AsyncSessionLocal() as session:
                await set_tenant_context(session, x_tenant_id)
                stmt = (
                    select(OutboxEvent)
                    .where(OutboxEvent.tenant_id == x_tenant_id)
                    .order_by(OutboxEvent.created_at.asc(), OutboxEvent.id.asc())
                )
                rows = (await session.execute(stmt)).scalars().all()

            for row in rows:
                if row.id not in seen_ids:
                    seen_ids.add(row.id)
                    payload = json.dumps(_serialize_event(row), default=str)
                    yield f"data: {payload}\n\n"

            if once or await request.is_disconnected():
                break
            await asyncio.sleep(2.0)

    return StreamingResponse(event_generator(), media_type="text/event-stream")
