"""Data access for official-notice refresh under tenant RLS."""

from typing import Any
from uuid import UUID

from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import MarketAwardRecord, Tender, TenderDocument, TenderVersion
from app.db.rls import set_tenant_context


class RefreshRepository:
    """Queries behind the due-refresh list and observed-notice processing."""

    async def list_due(self, session: AsyncSession, limit: int) -> list[dict[str, Any]]:
        """Cross-tenant scan through the SECURITY DEFINER function (identifiers and source ref only)."""
        result = await session.execute(
            text("SELECT id, tenant_id, source_portal, external_ref FROM public.tenders_due_for_refresh(:limit)"),
            {"limit": limit},
        )
        return [dict(row) for row in result.mappings()]

    async def lock_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender | None:
        """Lock the tender row, so concurrent observations of one notice cannot both create a version."""
        await set_tenant_context(session, tenant_id)
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id).with_for_update()
        return (await session.execute(stmt)).scalar_one_or_none()

    async def stamp(self, session: AsyncSession, tender_id: UUID, **timestamps: Any) -> None:
        """Set refresh timestamps without moving updated_at, which orders the workspace list."""
        await session.execute(
            update(Tender)
            .where(Tender.id == tender_id)
            .values(updated_at=Tender.updated_at, **timestamps)
            .execution_options(synchronize_session=False)
        )

    async def get_version(self, session: AsyncSession, version_id: UUID | None) -> TenderVersion | None:
        return await session.get(TenderVersion, version_id) if version_id else None

    async def has_notice_document(self, session: AsyncSession, tender_id: UUID, filename: str, sha256: str) -> bool:
        stmt = (
            select(TenderDocument.id)
            .join(TenderVersion, TenderDocument.tender_version_id == TenderVersion.id)
            .where(
                TenderVersion.tender_id == tender_id,
                TenderDocument.filename == filename,
                TenderDocument.sha256_hash == sha256,
            )
            .limit(1)
        )
        return (await session.execute(stmt)).first() is not None

    async def get_award(self, session: AsyncSession, tender_id: UUID) -> MarketAwardRecord | None:
        stmt = select(MarketAwardRecord).where(MarketAwardRecord.tender_id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()
