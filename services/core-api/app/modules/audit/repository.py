"""Data access repository for hash-chained audit_log entries under tenant RLS."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import AuditLog
from app.db.rls import set_tenant_context


class AuditRepository:
    """Repository for reading and appending immutable audit_log records."""

    async def get_latest_hash(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID | None,
    ) -> str:
        """Return the latest record_hash for (tenant_id, tender_id), or 'GENESIS'."""
        await set_tenant_context(session, tenant_id)
        stmt = select(AuditLog.record_hash).where(AuditLog.tenant_id == tenant_id)
        if tender_id is None:
            stmt = stmt.where(AuditLog.tender_id.is_(None))
        else:
            stmt = stmt.where(AuditLog.tender_id == tender_id)
        stmt = stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(1)
        latest = (await session.execute(stmt)).scalar_one_or_none()
        return latest or "GENESIS"

    async def list_by_tender(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        *,
        ascending: bool = False,
    ) -> list[AuditLog]:
        """Return all audit_log rows for a tender ordered by creation time."""
        await set_tenant_context(session, tenant_id)
        order_clauses = (
            (AuditLog.created_at.asc(), AuditLog.id.asc())
            if ascending
            else (AuditLog.created_at.desc(), AuditLog.id.desc())
        )
        stmt = (
            select(AuditLog)
            .where(
                AuditLog.tenant_id == tenant_id,
                AuditLog.tender_id == tender_id,
            )
            .order_by(*order_clauses)
        )
        return list((await session.execute(stmt)).scalars().all())

    async def create_log(self, session: AsyncSession, entry: AuditLog) -> AuditLog:
        """Persist a new audit_log row in the current transaction."""
        session.add(entry)
        await session.flush()
        return entry
