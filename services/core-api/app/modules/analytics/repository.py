"""SQL behind the imported-data analytics. Simulated rows are excluded here; tenant rows follow RLS."""

from collections.abc import Sequence
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Row, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import BoqItem, MarketAwardRecord, Tender, TenderVersion


class AnalyticsRepository:
    async def tender_rows(self, session: AsyncSession, tenant_id: UUID) -> Sequence[Row[Any]]:
        """Imported, not archived tenders with the closing time of their current version."""
        stmt = (
            select(
                Tender.buyer_name,
                Tender.buyer_country,
                Tender.source_portal,
                TenderVersion.closing_at_utc,
            )
            .outerjoin(TenderVersion, TenderVersion.id == Tender.current_version_id)
            .where(Tender.tenant_id == tenant_id, Tender.is_simulated_seed.is_(False), Tender.archived_at.is_(None))
        )
        return (await session.execute(stmt)).all()

    async def item_rows(self, session: AsyncSession, tenant_id: UUID) -> Sequence[Row[Any]]:
        """Items of the current version of each imported, not archived tender."""
        stmt = (
            select(BoqItem.description, BoqItem.hs_code, BoqItem.cpv_code, BoqItem.unit_of_measure, BoqItem.quantity)
            .join(Tender, Tender.current_version_id == BoqItem.tender_version_id)
            .where(Tender.tenant_id == tenant_id, Tender.is_simulated_seed.is_(False), Tender.archived_at.is_(None))
        )
        return (await session.execute(stmt)).all()

    async def award_rows(self, session: AsyncSession) -> Sequence[Row[Any]]:
        """Official award records that are not simulated: the public register plus this tenant's linked awards."""
        stmt = select(
            MarketAwardRecord.source_dataset,
            MarketAwardRecord.award_status,
            MarketAwardRecord.quantity_requested,
            MarketAwardRecord.quantity_unit,
            MarketAwardRecord.quantity_awarded,
            MarketAwardRecord.winner_name,
            MarketAwardRecord.currency,
            MarketAwardRecord.awarded_value,
            MarketAwardRecord.awarded_on,
            MarketAwardRecord.notice_published_on,
        ).where(MarketAwardRecord.is_simulated_seed.is_(False))
        return (await session.execute(stmt)).all()

