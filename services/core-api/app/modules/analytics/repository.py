"""SQL behind the imported-data analytics. Simulated rows are excluded here; tenant rows follow RLS."""

from collections.abc import Sequence
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Row, func, select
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



    async def filtered_award_rows(
        self,
        session: AsyncSession,
        *,
        buyer: str | None,
        cpv_division: str | None,
        country: str | None,
        from_date: date | None,
        to_date: date | None,
    ) -> Sequence[Row[Any]]:
        """Official, not simulated awards for a buyer, CPV division, buyer country and period (awarded or published)."""
        stmt = select(
            MarketAwardRecord.winner_name,
            MarketAwardRecord.currency,
            MarketAwardRecord.awarded_value,
            MarketAwardRecord.source_dataset,
        ).where(MarketAwardRecord.is_simulated_seed.is_(False))
        if buyer:
            stmt = stmt.where(func.lower(MarketAwardRecord.buyer_name) == buyer.casefold())
        if cpv_division:
            stmt = stmt.where(MarketAwardRecord.cpv_code.startswith(cpv_division))
        if country:
            stmt = stmt.where(MarketAwardRecord.buyer_country == country)
        period = func.coalesce(MarketAwardRecord.awarded_on, MarketAwardRecord.notice_published_on)
        if from_date:
            stmt = stmt.where(period >= from_date)
        if to_date:
            stmt = stmt.where(period <= to_date)
        return (await session.execute(stmt)).all()
