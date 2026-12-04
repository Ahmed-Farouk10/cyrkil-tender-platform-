"""Response shapes of the imported-data analytics. Every section is computed from imported tenders and official award records only."""

from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class AnalyticsScope(BaseModel):
    """What the figures cover: the dated range of the facts, the counts behind them and the sources."""

    model_config = ConfigDict(populate_by_name=True)

    from_date: date | None = Field(alias="from")
    to_date: date | None = Field(alias="to")
    tender_count: int
    award_count: int
    sources: list[str]


class BuyerDemand(BaseModel):
    buyer: str
    country: str
    tender_count: int


class CountryDemand(BaseModel):
    country: str
    tender_count: int


class MonthDemand(BaseModel):
    month: str
    tender_count: int


class ItemQuantityRangeItem(BaseModel):
    item: str
    unit: str
    minimum: Decimal
    median: Decimal
    maximum: Decimal
    sample_size: int


class UnitBalance(BaseModel):
    unit: str
    requested_total: Decimal
    requested_count: int
    awarded_total: Decimal
    awarded_count: int


class WinnerRecord(BaseModel):
    winner: str
    award_count: int
    awarded_value_by_currency: dict[str, Decimal]


class ImportedAnalyticsResponse(BaseModel):
    dataset: Literal["IMPORTED"] = "IMPORTED"
    scope: AnalyticsScope
    demand_by_buyer: list[BuyerDemand]
    demand_by_country: list[CountryDemand]
    demand_by_month: list[MonthDemand]
    undated_tender_count: int
    quantity_ranges: list[ItemQuantityRangeItem]
    requested_vs_awarded: list[UnitBalance]
    competitors: list[WinnerRecord]


class MarketShareWinner(BaseModel):
    winner: str
    award_count: int
    # Share of the awards by count, 0 to 1 as an exact decimal string.
    count_share: str
    valued_count: int
    # Share of the value per currency; a currency with no published value is absent, never converted.
    value_share_by_currency: dict[str, str]


class MarketShareScope(BaseModel):
    buyer: str | None
    cpv_division: str | None
    country: str | None
    from_date: date | None = Field(alias="from")
    to_date: date | None = Field(alias="to")
    record_count: int
    unnamed_count: int
    sources: list[str]

    model_config = ConfigDict(populate_by_name=True)


class MarketShareResponse(BaseModel):
    dataset: Literal["IMPORTED"] = "IMPORTED"
    scope: MarketShareScope
    winners: list[MarketShareWinner]
