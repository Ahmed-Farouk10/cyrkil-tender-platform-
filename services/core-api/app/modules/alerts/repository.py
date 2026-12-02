"""Repository queries for tenant-scoped outbox alerts."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import OutboxEvent
from app.db.rls import set_tenant_context


async def list_tender_outbox_events(
    session: AsyncSession,
    tenant_id: UUID,
    tender_id: UUID,
) -> list[OutboxEvent]:
    """Return all outbox events for a specific tender ordered by (created_at, id)."""
    await set_tenant_context(session, tenant_id)
    stmt = (
        select(OutboxEvent)
        .where(
            OutboxEvent.tenant_id == tenant_id,
            OutboxEvent.tender_id == tender_id,
        )
        .order_by(OutboxEvent.created_at.asc(), OutboxEvent.id.asc())
    )
    return list((await session.execute(stmt)).scalars().all())


async def list_outbox_events_after(
    session: AsyncSession,
    tenant_id: UUID,
    after: tuple[datetime, UUID] | None = None,
) -> list[OutboxEvent]:
    """Return tenant outbox events strictly after the (created_at, id) cursor."""
    await set_tenant_context(session, tenant_id)
    stmt = select(OutboxEvent).where(OutboxEvent.tenant_id == tenant_id)
    if after is not None:
        stmt = stmt.where(tuple_(OutboxEvent.created_at, OutboxEvent.id) > after)
    stmt = stmt.order_by(OutboxEvent.created_at.asc(), OutboxEvent.id.asc())
    return list((await session.execute(stmt)).scalars().all())
