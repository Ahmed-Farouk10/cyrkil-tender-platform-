"""Imported-data analytics: demand from tenders, quantities from their items, requested vs awarded and competitors from official awards."""

from collections import Counter
from collections.abc import Iterable, Sequence
from datetime import UTC, date
from typing import Any
from uuid import UUID

from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.rls import set_tenant_context
from app.modules.analytics.repository import AnalyticsRepository
from app.modules.analytics.rules import (
    item_key,
    item_quantity_ranges,
    market_shares,
    month_of,
    requested_vs_awarded,
    winner_totals,
)
from app.modules.analytics.schemas import (
    AnalyticsScope,
    BuyerDemand,
    CountryDemand,
    ImportedAnalyticsResponse,
    ItemQuantityRangeItem,
    MarketShareResponse,
    MarketShareScope,
    MarketShareWinner,
    MonthDemand,
    UnitBalance,
    WinnerRecord,
)

_TOP_BUYERS = 20
_TOP_ITEMS = 50
_TOP_WINNERS = 50


def _scope(tenders: Sequence[Row[Any]], awards: Sequence[Row[Any]]) -> AnalyticsScope:
    dates: list[date] = [t.closing_at_utc.astimezone(UTC).date() for t in tenders if t.closing_at_utc is not None]
    for award in awards:
        dates.extend(d for d in (award.awarded_on, award.notice_published_on) if d is not None)
    sources = {t.source_portal for t in tenders} | {a.source_dataset for a in awards}
    return AnalyticsScope(
        from_date=min(dates, default=None),
        to_date=max(dates, default=None),
        tender_count=len(tenders),
        award_count=len(awards),
        sources=sorted(sources),
    )


def _demand(tenders: Sequence[Row[Any]]) -> tuple[list[BuyerDemand], list[CountryDemand], list[MonthDemand], int]:
    buyers = Counter((t.buyer_name, t.buyer_country) for t in tenders)
    countries = Counter(t.buyer_country for t in tenders)
    months = Counter(
        month_of(t.closing_at_utc.astimezone(UTC).date()) for t in tenders if t.closing_at_utc is not None
    )
    undated = sum(1 for t in tenders if t.closing_at_utc is None)
    return (
        [BuyerDemand(buyer=b, country=c, tender_count=n) for (b, c), n in buyers.most_common(_TOP_BUYERS)],
        [CountryDemand(country=c, tender_count=n) for c, n in countries.most_common()],
        [MonthDemand(month=m, tender_count=n) for m, n in sorted(months.items())],
        undated,
    )


def _competitors(awards: Sequence[Row[Any]]) -> list[WinnerRecord]:
    counts = Counter(a.winner_name for a in awards if a.winner_name)
    totals = winner_totals((a.winner_name, a.currency, a.awarded_value) for a in awards)
    return [
        WinnerRecord(
            winner=winner,
            award_count=count,
            awarded_value_by_currency={cur: str(v) for cur, v in totals.get(winner, {}).items()},
        )
        for winner, count in counts.most_common(_TOP_WINNERS)
    ]


def _quantities(items: Iterable[Row[Any]]) -> list[ItemQuantityRangeItem]:
    rows = ((item_key(i.hs_code, i.cpv_code, i.description), i.unit_of_measure, i.quantity) for i in items)
    return [
        ItemQuantityRangeItem(
            item=r.item,
            unit=r.unit,
            minimum=r.quantity.minimum,
            median=r.quantity.median,
            maximum=r.quantity.maximum,
            sample_size=r.quantity.sample_size,
        )
        for r in item_quantity_ranges(rows)[:_TOP_ITEMS]
    ]


class ImportedAnalyticsService:
    def __init__(self, repository: AnalyticsRepository | None = None) -> None:
        self._repository = repository or AnalyticsRepository()

    async def summary(self, session: AsyncSession, tenant_id: UUID) -> ImportedAnalyticsResponse:
        await set_tenant_context(session, tenant_id)
        tenders = await self._repository.tender_rows(session, tenant_id)
        items = await self._repository.item_rows(session, tenant_id)
        awards = await self._repository.award_rows(session)
        buyers, countries, months, undated = _demand(tenders)
        balances = requested_vs_awarded((a.quantity_unit, a.quantity_requested, a.quantity_awarded) for a in awards)
        return ImportedAnalyticsResponse(
            scope=_scope(tenders, awards),
            demand_by_buyer=buyers,
            demand_by_country=countries,
            demand_by_month=months,
            undated_tender_count=undated,
            quantity_ranges=_quantities(items),
            requested_vs_awarded=[UnitBalance(**vars(balance)) for balance in balances],
            competitors=_competitors(awards),
        )

    async def market_share(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        *,
        buyer: str | None,
        cpv_division: str | None,
        country: str | None,
        from_date: date | None,
        to_date: date | None,
    ) -> MarketShareResponse:
        """Competitor share of imported official awards for one buyer, CPV division, country and period."""
        await set_tenant_context(session, tenant_id)
        buyer = buyer.strip() if buyer and buyer.strip() else None
        country = country.upper() if country else None
        rows = await self._repository.filtered_award_rows(
            session,
            buyer=buyer,
            cpv_division=cpv_division,
            country=country,
            from_date=from_date,
            to_date=to_date,
        )
        shares, unnamed = market_shares((r.winner_name, r.currency, r.awarded_value) for r in rows)
        return MarketShareResponse(
            scope=MarketShareScope(
                buyer=buyer,
                cpv_division=cpv_division,
                country=country,
                from_date=from_date,
                to_date=to_date,
                record_count=len(rows),
                unnamed_count=unnamed,
                sources=sorted({r.source_dataset for r in rows}),
            ),
            winners=[
                MarketShareWinner(
                    winner=s.winner,
                    award_count=s.award_count,
                    count_share=str(s.count_share),
                    valued_count=s.valued_count,
                    value_share_by_currency={cur: str(share) for cur, share in s.value_share_by_currency.items()},
                )
                for s in shares[:_TOP_WINNERS]
            ],
        )
