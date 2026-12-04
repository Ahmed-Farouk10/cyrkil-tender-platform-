"""Repository queries for tenant-scoped outbox alerts."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import func, or_, select, text, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import OutboxEvent, RoutingRule, Tender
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


async def list_due_event_refs(session: AsyncSession, limit: int) -> list[tuple[UUID, UUID]]:
    """Return (event_id, tenant_id) of due events across tenants, oldest first (see migration 0008)."""
    rows = await session.execute(
        text("SELECT id, tenant_id FROM public.outbox_due_events(:limit)"), {"limit": limit}
    )
    return [(row.id, row.tenant_id) for row in rows]


async def lock_due_event(session: AsyncSession, tenant_id: UUID, event_id: UUID) -> OutboxEvent | None:
    """Lock one still-due event until commit; None if another run holds it or already handled it."""
    await set_tenant_context(session, tenant_id)
    stmt = (
        select(OutboxEvent)
        .where(
            OutboxEvent.id == event_id,
            OutboxEvent.status == "PENDING",
            or_(OutboxEvent.scheduled_for_utc.is_(None), OutboxEvent.scheduled_for_utc <= func.now()),
            or_(OutboxEvent.next_attempt_at.is_(None), OutboxEvent.next_attempt_at <= func.now()),
        )
        .with_for_update(skip_locked=True)
    )
    return (await session.execute(stmt)).scalar_one_or_none()


async def get_routing_rule(session: AsyncSession, tenant_id: UUID, rule_id: UUID) -> RoutingRule | None:
    """The rule under the session's tenant context; None once it was deleted."""
    stmt = select(RoutingRule).where(RoutingRule.tenant_id == tenant_id, RoutingRule.id == rule_id)
    return (await session.execute(stmt)).scalar_one_or_none()


async def get_tender(session: AsyncSession, tender_id: UUID) -> Tender | None:
    """Return the tender under the session's current tenant context."""
    return await session.get(Tender, tender_id)
