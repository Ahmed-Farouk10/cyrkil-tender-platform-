"""Deterministic shipping and requirements rules: landed cost, origin eligibility, route legs, arrival against a required
date, the ranking of supply options, and requirement review. Every figure here is one a person entered. Nothing estimates
duty, and no model output is read.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal

REVIEW_AFTER_DAYS = 90
_QUANT_4 = Decimal("0.0001")
_SEA_AIR = ("SEA", "AIR")
_LAND = ("ROAD", "RAIL")
# Lower is better: exempt goods rank ahead of preferential, then standard, and unknown treatment last.
CUSTOMS_ORDER: dict[str, int] = {"EXEMPT": 0, "PREFERENTIAL": 1, "STANDARD": 2, "UNKNOWN": 3}

OriginStatus = Literal["ELIGIBLE", "NOT_ELIGIBLE", "NOT_PUBLISHED"]
# A structured reason: a stable code the screen turns into EN or FR text, plus the values it needs. Never a sentence.
Reason = dict[str, Any]


def _reason(code: str, **params: Any) -> Reason:
    return {"code": code, "params": params}


@dataclass(frozen=True)
class CostLineFacts:
    kind: str
    amount: Decimal
    # None means the line is in its option's currency, which is how lines are stored today.
    currency: str | None = None


@dataclass(frozen=True)
class LegFacts:
    seq: int
    from_point: str
    to_point: str
    mode: str
    transit_days: int
    clearance_days: int | None
    storage_days: int | None
    distance_km: Decimal | None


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
    legs: tuple[LegFacts, ...] = ()
    customs_treatment: str = "UNKNOWN"


@dataclass(frozen=True)
class LandedFigure:
    """Landed total in one currency, or None with the reason it was not summed."""

    amount: Decimal | None
    currency: str | None
    reason: Reason | None


@dataclass(frozen=True)
class RankedOption:
    option_id: str
    landed_total: Decimal | None
    landed_total_currency: str | None
    landed_total_reason: Reason | None
    origin_status: OriginStatus
    arrival_on: date | None
    arrives_before_required: bool | None
    rank: int | None
    door_to_door_days: int | None = None
    exit_point: str | None = None
    entry_point: str | None = None
    customs_treatment: str = "UNKNOWN"
    total_distance_km: Decimal | None = None
    # Why this option is ranked ahead of the next one in its currency. Empty for the last one and for unranked options.
    reasons: list[Reason] = field(default_factory=list)


@dataclass(frozen=True)
class _Standing:
    currency: str
    amount: Decimal
    arrival: date | None
    customs_treatment: str
    distance_km: Decimal | None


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
            _reason("MIXED_CURRENCY_LINES", option_currency=option_currency, other_currencies=foreign),
        )
    return LandedFigure(landed_total(lines), option_currency, None)


def origin_status(country: str, eligibility: Mapping[str, bool]) -> OriginStatus:
    """ELIGIBLE or NOT_ELIGIBLE only when a person has recorded it; otherwise NOT_PUBLISHED, never a guess."""
    if country not in eligibility:
        return "NOT_PUBLISHED"
    return "ELIGIBLE" if eligibility[country] else "NOT_ELIGIBLE"


def door_to_door_days(legs: Sequence[LegFacts]) -> int | None:
    """Transit, clearance and storage days summed over the legs. Blank clearance or storage counts as none entered."""
    if not legs:
        return None
    return sum(leg.transit_days + (leg.clearance_days or 0) + (leg.storage_days or 0) for leg in legs)


def exit_point(legs: Sequence[LegFacts]) -> str | None:
    """Where the goods leave the origin: the first leg's starting point."""
    ordered = sorted(legs, key=lambda leg: leg.seq)
    return ordered[0].from_point if ordered else None


def entry_point(legs: Sequence[LegFacts]) -> str | None:
    """Where the goods enter the road or rail network: the start of the first road or rail leg that follows sea or air.

    With no such change of mode, the route ends at the last leg's destination.
    """
    ordered = sorted(legs, key=lambda leg: leg.seq)
    for previous, leg in zip(ordered, ordered[1:]):
        if leg.mode in _LAND and previous.mode in _SEA_AIR:
            return leg.from_point
    return ordered[-1].to_point if ordered else None


def total_distance_km(legs: Sequence[LegFacts]) -> Decimal | None:
    """Sum of the leg distances; unknown when there are no legs or any leg has no distance, so a partial sum is never shown."""
    if not legs or any(leg.distance_km is None for leg in legs):
        return None
    return sum((leg.distance_km for leg in legs), Decimal("0")).quantize(_QUANT_4, rounding=ROUND_HALF_UP)


def effective_transit_days(option: OptionFacts) -> int | None:
    """The door-to-door days when the option has legs; otherwise the option's own transit days."""
    if option.legs:
        return door_to_door_days(option.legs)
    return option.transit_days


def arrival_on(option: OptionFacts) -> date | None:
    """A stored arrival date wins; otherwise ship date plus transit days; unknown when neither is entered."""
    if option.arrival_on is not None:
        return option.arrival_on
    transit = effective_transit_days(option)
    if option.ship_on is not None and transit is not None:
        return option.ship_on + timedelta(days=transit)
    return None


def arrives_before(arrival: date | None, required_by: date | None) -> bool | None:
    """None when either date is unknown: the comparison is then not shown as met or missed."""
    if arrival is None or required_by is None:
        return None
    return arrival <= required_by


def _order_key(standing: _Standing, option_id: str) -> tuple[object, ...]:
    """Ranking within one currency: landed total, then arrival (unknown last), customs treatment, then distance (unknown last)."""
    return (
        standing.amount,
        standing.arrival is None,
        standing.arrival or date.min,
        CUSTOMS_ORDER[standing.customs_treatment],
        standing.distance_km is None,
        standing.distance_km or Decimal("0"),
        option_id,
    )


def _beats_reason(better: _Standing, worse: _Standing) -> Reason:
    """Why `better` is ranked ahead of `worse`: the first rule on which they differ. The rules are sequential, so this is the deciding one."""
    if better.amount != worse.amount:
        diff = format((worse.amount - better.amount).normalize(), "f")
        return _reason("LOWER_LANDED_COST", amount=diff, currency=better.currency)
    if better.arrival != worse.arrival:
        if better.arrival is not None and worse.arrival is not None:
            return _reason("SAME_COST_EARLIER_ARRIVAL", days=(worse.arrival - better.arrival).days)
        return _reason("SAME_COST_ARRIVAL_RECORDED_HERE_ONLY")
    if better.customs_treatment != worse.customs_treatment:
        return _reason("CUSTOMS_TREATMENT_AHEAD", treatment=better.customs_treatment, next_treatment=worse.customs_treatment)
    if better.distance_km != worse.distance_km:
        if better.distance_km is not None and worse.distance_km is not None:
            return _reason("SHORTER_DISTANCE", km=format((worse.distance_km - better.distance_km).normalize(), "f"))
        return _reason("DISTANCE_RECORDED_HERE_ONLY")
    return _reason("SAME_ON_EVERY_RULE")


def rank_options(
    options: Sequence[OptionFacts], eligibility: Mapping[str, bool], required_by: date | None
) -> list[RankedOption]:
    """Options with their landed total, origin status, route and arrival check, ranked where the origin is eligible.

    Only options whose origin is recorded as eligible are ranked, cheapest landed total first, and only within one
    currency: totals in different currencies are never compared with each other. Ties go to the earlier arrival, then
    the better customs treatment, then the shorter total distance. An option that arrives after the required date is
    still ranked; the flag is shown beside it, not used to drop it.
    """
    figures = []
    standings: dict[str, _Standing] = {}
    for option in options:
        figure = landed_figure(option.lines, option.currency)
        status = origin_status(option.origin_country, eligibility)
        arrival = arrival_on(option)
        distance = total_distance_km(option.legs)
        figures.append((option, figure, status, arrival, distance))
        if status == "ELIGIBLE" and figure.amount is not None and figure.currency is not None:
            standings[str(option.option_id)] = _Standing(
                currency=figure.currency,
                amount=figure.amount,
                arrival=arrival,
                customs_treatment=option.customs_treatment,
                distance_km=distance,
            )

    ordered = sorted(standings, key=lambda oid: (standings[oid].currency, _order_key(standings[oid], oid)))
    rank_of: dict[str, int] = {}
    reasons_of: dict[str, list[Reason]] = {}
    position = 0
    for index, option_id in enumerate(ordered):
        standing = standings[option_id]
        if index == 0 or standings[ordered[index - 1]].currency != standing.currency:
            position = 0
        position += 1
        rank_of[option_id] = position
        if index + 1 < len(ordered) and standings[ordered[index + 1]].currency == standing.currency:
            reasons_of[option_id] = [_beats_reason(standing, standings[ordered[index + 1]])]

    rows = []
    for option, figure, status, arrival, distance in figures:
        option_id = str(option.option_id)
        rows.append(
            RankedOption(
                option_id=option_id,
                landed_total=figure.amount,
                landed_total_currency=figure.currency,
                landed_total_reason=figure.reason,
                origin_status=status,
                arrival_on=arrival,
                arrives_before_required=arrives_before(arrival, required_by),
                rank=rank_of.get(option_id),
                door_to_door_days=door_to_door_days(option.legs),
                exit_point=exit_point(option.legs),
                entry_point=entry_point(option.legs),
                customs_treatment=option.customs_treatment,
                total_distance_km=distance,
                reasons=reasons_of.get(option_id, []),
            )
        )
    return rows


def needs_review(last_checked_on: date | None, today: date) -> bool:
    """A requirement needs review when it was never checked or was checked more than REVIEW_AFTER_DAYS ago."""
    return last_checked_on is None or (today - last_checked_on).days > REVIEW_AFTER_DAYS
