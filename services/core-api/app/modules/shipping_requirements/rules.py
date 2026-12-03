"""Deterministic shipping and requirements rules: landed cost, origin eligibility, arrival against a required date,
and requirement review. Every figure here is one a person entered. Nothing estimates duty, and no model output is read.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

REVIEW_AFTER_DAYS = 90
_QUANT_4 = Decimal("0.0001")

OriginStatus = Literal["ELIGIBLE", "NOT_ELIGIBLE", "NOT_PUBLISHED"]


@dataclass(frozen=True)
class CostLineFacts:
    kind: str
    amount: Decimal
    # None means the line is in its option's currency, which is how lines are stored today.
    currency: str | None = None


@dataclass(frozen=True)
class OptionFacts:
    option_id: str
    origin_country: str
    basis: str
    lines: tuple[CostLineFacts, ...]
    ship_on: date | None
    transit_days: int | None
    arrival_on: date | None
    currency: str = ""


@dataclass(frozen=True)
class LandedFigure:
    """Landed total in one currency, or None with the reason it was not summed."""

    amount: Decimal | None
    currency: str | None
    reason: str | None


@dataclass(frozen=True)
class RankedOption:
    option_id: str
    landed_total: Decimal | None
    landed_total_currency: str | None
    landed_total_reason: str | None
    origin_status: OriginStatus
    arrival_on: date | None
    arrives_before_required: bool | None
    rank: int | None


def landed_total(lines: Sequence[CostLineFacts]) -> Decimal:
    """Sum of the entered cost lines, rounded half-up to four places."""
    total = sum((line.amount for line in lines), Decimal("0"))
    return total.quantize(_QUANT_4, rounding=ROUND_HALF_UP)


def landed_figure(lines: Sequence[CostLineFacts], option_currency: str) -> LandedFigure:
    """Landed total in the option's currency. Lines in another currency are never added in: no rate is entered here."""
    foreign = sorted({line.currency for line in lines if line.currency not in (None, option_currency)})
    if foreign:
        return LandedFigure(
            None,
            None,
            f"Cost lines are in {option_currency} and {', '.join(foreign)}. No rate is entered, so they are not summed.",
        )
    return LandedFigure(landed_total(lines), option_currency, None)


def origin_status(country: str, eligibility: Mapping[str, bool]) -> OriginStatus:
    """ELIGIBLE or NOT_ELIGIBLE only when a person has recorded it; otherwise NOT_PUBLISHED, never a guess."""
    if country not in eligibility:
        return "NOT_PUBLISHED"
    return "ELIGIBLE" if eligibility[country] else "NOT_ELIGIBLE"


def arrival_on(option: OptionFacts) -> date | None:
    """A stored arrival date wins; otherwise ship date plus transit days; unknown when neither is entered."""
    if option.arrival_on is not None:
        return option.arrival_on
    if option.ship_on is not None and option.transit_days is not None:
        return option.ship_on + timedelta(days=option.transit_days)
    return None


def arrives_before(arrival: date | None, required_by: date | None) -> bool | None:
    """None when either date is unknown: the comparison is then not shown as met or missed."""
    if arrival is None or required_by is None:
        return None
    return arrival <= required_by


def rank_options(
    options: Sequence[OptionFacts], eligibility: Mapping[str, bool], required_by: date | None
) -> list[RankedOption]:
    """Options with their landed total, origin status and arrival check.

    Only options whose origin is recorded as eligible are ranked, cheapest landed total first. An option that
    arrives after the required date is still ranked; the flag is shown beside it, not used to drop it.
    """
    figures = [
        (option, landed_figure(option.lines, option.currency), origin_status(option.origin_country, eligibility), arrival_on(option))
        for option in options
    ]
    # Ranked only among eligible options with a total, and only within one currency: totals in different
    # currencies are never compared with each other.
    eligible = sorted(
        (figure.currency or "", figure.amount, option.option_id)
        for option, figure, status, _ in figures
        if status == "ELIGIBLE" and figure.amount is not None
    )
    rank_of: dict[str, int] = {}
    position_in_currency: dict[str, int] = {}
    for currency, _, option_id in eligible:
        position_in_currency[currency] = position_in_currency.get(currency, 0) + 1
        rank_of[option_id] = position_in_currency[currency]
    return [
        RankedOption(
            option_id=option.option_id,
            landed_total=figure.amount,
            landed_total_currency=figure.currency,
            landed_total_reason=figure.reason,
            origin_status=status,
            arrival_on=arrival,
            arrives_before_required=arrives_before(arrival, required_by),
            rank=rank_of.get(option.option_id),
        )
        for option, figure, status, arrival in figures
    ]


def needs_review(last_checked_on: date | None, today: date) -> bool:
    """A requirement needs review when it was never checked or was checked more than REVIEW_AFTER_DAYS ago."""
    return last_checked_on is None or (today - last_checked_on).days > REVIEW_AFTER_DAYS
