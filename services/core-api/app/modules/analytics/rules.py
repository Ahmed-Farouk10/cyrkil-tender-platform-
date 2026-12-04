"""Pure rules of the imported-data analytics: quantity ranges, requested vs awarded, winners. No I/O."""

from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

_QUANTUM = Decimal("0.0001")


def quantize(value: Decimal) -> Decimal:
    return value.quantize(_QUANTUM, rounding=ROUND_HALF_UP)


def month_of(day: date) -> str:
    return f"{day.year:04d}-{day.month:02d}"


def item_key(hs_code: str | None, cpv_code: str | None, description: str) -> str:
    """Identity of an item across tenders: its HS code, else its CPV code, else its description."""
    if hs_code:
        return f"HS {hs_code.strip()}"
    if cpv_code:
        return f"CPV {cpv_code.strip()}"
    return " ".join(description.split()).casefold()


@dataclass(frozen=True)
class QuantityRange:
    minimum: Decimal
    median: Decimal
    maximum: Decimal
    sample_size: int


def quantity_range(values: list[Decimal]) -> QuantityRange | None:
    if not values:
        return None
    ordered = sorted(values)
    middle = len(ordered) // 2
    if len(ordered) % 2:
        median = ordered[middle]
    else:
        median = (ordered[middle - 1] + ordered[middle]) / 2
    return QuantityRange(quantize(ordered[0]), quantize(median), quantize(ordered[-1]), len(ordered))


@dataclass(frozen=True)
class ItemQuantityRange:
    item: str
    unit: str
    quantity: QuantityRange


def item_quantity_ranges(rows: Iterable[tuple[str, str | None, Decimal | None]]) -> list[ItemQuantityRange]:
    """Published quantity range per item and unit. Quantities in different units are never combined."""
    grouped: dict[tuple[str, str], list[Decimal]] = defaultdict(list)
    for item, unit, quantity in rows:
        if unit and quantity is not None:
            grouped[(item, unit)].append(quantity)
    ranges = [
        ItemQuantityRange(item=item, unit=unit, quantity=found)
        for (item, unit), values in grouped.items()
        if (found := quantity_range(values)) is not None
    ]
    return sorted(ranges, key=lambda r: (-r.quantity.sample_size, r.item, r.unit))


@dataclass(frozen=True)
class UnitTotals:
    unit: str
    requested_total: Decimal
    requested_count: int
    awarded_total: Decimal
    awarded_count: int


def requested_vs_awarded(rows: Iterable[tuple[str, Decimal | None, Decimal | None]]) -> list[UnitTotals]:
    """Requested and awarded quantities summed per unit; a missing quantity is left out of its own total only."""
    requested: dict[str, list[Decimal]] = defaultdict(list)
    awarded: dict[str, list[Decimal]] = defaultdict(list)
    for unit, asked, got in rows:
        if asked is not None:
            requested[unit].append(asked)
        if got is not None:
            awarded[unit].append(got)
    units = sorted(set(requested) | set(awarded))
    return [
        UnitTotals(
            unit=unit,
            requested_total=quantize(sum(requested[unit], Decimal(0))),
            requested_count=len(requested[unit]),
            awarded_total=quantize(sum(awarded[unit], Decimal(0))),
            awarded_count=len(awarded[unit]),
        )
        for unit in units
    ]


def winner_totals(rows: Iterable[tuple[str | None, str | None, Decimal | None]]) -> dict[str, dict[str, Decimal]]:
    """Awarded value per winner, kept apart per currency. Rows without a winner, value or currency add no value."""
    totals: dict[str, dict[str, Decimal]] = defaultdict(lambda: defaultdict(lambda: Decimal(0)))
    for winner, currency, value in rows:
        if winner and currency and value is not None:
            totals[winner][currency] += value
    return {winner: {cur: quantize(amount) for cur, amount in by_cur.items()} for winner, by_cur in totals.items()}


@dataclass(frozen=True)
class WinnerShare:
    winner: str
    award_count: int
    count_share: Decimal
    # Share of the value per currency. A currency is never added to or compared with another.
    value_share_by_currency: dict[str, Decimal]
    valued_count: int


def market_shares(
    rows: Iterable[tuple[str | None, str | None, Decimal | None]],
) -> tuple[list[WinnerShare], int]:
    """Each winner's share of the awards by count, and of the value per currency.

    Rows are (winner, currency, value). An award without a value counts in the count share only. A row without
    a winner is left out of the shares and returned as the second item.
    """
    counts: Counter[str] = Counter()
    valued: Counter[str] = Counter()
    by_winner: dict[str, dict[str, Decimal]] = defaultdict(lambda: defaultdict(lambda: Decimal(0)))
    currency_totals: dict[str, Decimal] = defaultdict(lambda: Decimal(0))
    unnamed = 0
    for winner, currency, value in rows:
        if not winner:
            unnamed += 1
            continue
        counts[winner] += 1
        if currency and value is not None:
            valued[winner] += 1
            by_winner[winner][currency] += value
            currency_totals[currency] += value
    named_total = sum(counts.values())
    shares = [
        WinnerShare(
            winner=winner,
            award_count=count,
            count_share=quantize(Decimal(count) / Decimal(named_total)),
            value_share_by_currency={
                currency: quantize(amount / currency_totals[currency])
                for currency, amount in by_winner[winner].items()
                if currency_totals[currency]
            },
            valued_count=valued[winner],
        )
        for winner, count in counts.items()
    ]
    shares.sort(key=lambda s: (-s.award_count, s.winner))
    return shares, unnamed
