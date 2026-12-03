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


@dataclass(frozen=True)
class OptionFacts:
    option_id: str
    origin_country: str
    basis: str
    lines: tuple[CostLineFacts, ...]
    ship_on: date | None
    transit_days: int | None
    arrival_on: date | None


@dataclass(frozen=True)
class RankedOption:
    option_id: str
    landed_total: Decimal
    origin_status: OriginStatus
    arrival_on: date | None
    arrives_before_required: bool | None
    rank: int | None


def landed_total(lines: Sequence[CostLineFacts]) -> Decimal:
    """Sum of the entered cost lines, rounded half-up to four places."""
    total = sum((line.amount for line in lines), Decimal("0"))
    return total.quantize(_QUANT_4, rounding=ROUND_HALF_UP)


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
        (option.option_id, landed_total(option.lines), origin_status(option.origin_country, eligibility), arrival_on(option))
        for option in options
    ]
    eligible = sorted((total, option_id) for option_id, total, status, _ in figures if status == "ELIGIBLE")
    rank_of = {option_id: position for position, (_, option_id) in enumerate(eligible, start=1)}
    return [
        RankedOption(
            option_id=option_id,
            landed_total=total,
            origin_status=status,
            arrival_on=arrival,
            arrives_before_required=arrives_before(arrival, required_by),
            rank=rank_of.get(option_id),
        )
        for option_id, total, status, arrival in figures
    ]


def needs_review(last_checked_on: date | None, today: date) -> bool:
    """A requirement needs review when it was never checked or was checked more than REVIEW_AFTER_DAYS ago."""
    return last_checked_on is None or (today - last_checked_on).days > REVIEW_AFTER_DAYS
