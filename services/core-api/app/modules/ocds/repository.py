"""SQL for the OCDS export. Row-level security isolates tenants; the caller sets the tenant context first."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import BoqItem, MarketAwardRecord, Tender, TenderVersion


class OcdsRepository:
    async def tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender | None:
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def versions(self, session: AsyncSession, tender_id: UUID) -> Sequence[TenderVersion]:
        stmt = select(TenderVersion).where(TenderVersion.tender_id == tender_id).order_by(TenderVersion.version_number)
        return (await session.execute(stmt)).scalars().all()

    async def items(self, session: AsyncSession, version_ids: list[UUID]) -> Sequence[BoqItem]:
        stmt = select(BoqItem).where(BoqItem.tender_version_id.in_(version_ids)).order_by(BoqItem.item_code, BoqItem.id)
        return (await session.execute(stmt)).scalars().all()

    async def award(self, session: AsyncSession, tender_id: UUID) -> MarketAwardRecord | None:
        stmt = (
            select(MarketAwardRecord)
            .where(MarketAwardRecord.tender_id == tender_id)
            .order_by(MarketAwardRecord.awarded_on.desc().nulls_last(), MarketAwardRecord.notice_ref)
            .limit(1)
        )
        return (await session.execute(stmt)).scalar_one_or_none()
