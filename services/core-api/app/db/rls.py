"""Transaction-scoped PostgreSQL Row-Level Security (RLS) helper."""

from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session


async def set_tenant_context(session: AsyncSession, tenant_id: UUID) -> None:
    """Bind app.current_tenant_id for the current transaction only."""
    if not session.in_transaction():
        await session.begin()
    await session.execute(
        text("SELECT set_config('app.current_tenant_id', :tenant_id, true)"),
        {"tenant_id": str(tenant_id)},
    )


def set_tenant_context_sync(session: Session, tenant_id: UUID) -> None:
    """Synchronous variant for CLI scripts and seeders."""
    if not session.in_transaction():
        session.begin()
    session.execute(
        text("SELECT set_config('app.current_tenant_id', :tenant_id, true)"),
        {"tenant_id": str(tenant_id)},
    )
