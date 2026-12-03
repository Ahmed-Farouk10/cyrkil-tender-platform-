"""Rules of the imported-data analytics: quantity ranges per unit, requested vs awarded, winners per currency."""

from datetime import date
from decimal import Decimal

from app.modules.analytics.rules import (
    item_key,
    item_quantity_ranges,
    month_of,
    quantity_range,
    requested_vs_awarded,
    winner_totals,
)


def test_quantity_range_uses_middle_value_for_odd_and_mean_for_even_counts() -> None:
    odd = quantity_range([Decimal("5"), Decimal("1"), Decimal("9")])
    assert odd is not None
    assert (odd.minimum, odd.median, odd.maximum, odd.sample_size) == (
        Decimal("1.0000"),
        Decimal("5.0000"),
        Decimal("9.0000"),
        3,
    )
    even = quantity_range([Decimal("1"), Decimal("2"), Decimal("3"), Decimal("4")])
    assert even is not None
    assert even.median == Decimal("2.5000")


def test_quantity_range_of_nothing_is_absent() -> None:
    assert quantity_range([]) is None


def test_median_rounds_half_up_to_four_places() -> None:
    result = quantity_range([Decimal("0.00005"), Decimal("0.00006")])
    assert result is not None
    assert result.median == Decimal("0.0001")


def test_item_quantity_ranges_never_combine_units_and_skip_missing_values() -> None:
    rows = [
        ("HS 8413.70", "EA", Decimal("2")),
        ("HS 8413.70", "EA", Decimal("6")),
        ("HS 8413.70", "M", Decimal("100")),
        ("HS 8413.70", None, Decimal("7")),
        ("HS 8413.70", "EA", None),
    ]
    ranges = {(r.item, r.unit): r.quantity for r in item_quantity_ranges(rows)}
    assert set(ranges) == {("HS 8413.70", "EA"), ("HS 8413.70", "M")}
    assert ranges[("HS 8413.70", "EA")].sample_size == 2
    assert ranges[("HS 8413.70", "EA")].maximum == Decimal("6.0000")
    assert ranges[("HS 8413.70", "M")].minimum == Decimal("100.0000")


def test_item_key_prefers_hs_then_cpv_then_normalised_description() -> None:
    assert item_key("8413.70", "42122220-8", "Pump") == "HS 8413.70"
    assert item_key(None, "42122220-8", "Pump") == "CPV 42122220-8"
    assert item_key(None, None, "  Centrifugal   PUMP ") == "centrifugal pump"


def test_requested_and_awarded_are_summed_per_unit() -> None:
    rows = [
        ("EA", Decimal("10"), Decimal("8")),
        ("EA", Decimal("5"), None),
        ("M", None, Decimal("40")),
    ]
    totals = {t.unit: t for t in requested_vs_awarded(rows)}
    assert totals["EA"].requested_total == Decimal("15.0000")
    assert totals["EA"].requested_count == 2
    assert totals["EA"].awarded_total == Decimal("8.0000")
    assert totals["EA"].awarded_count == 1
    assert totals["M"].requested_count == 0
    assert totals["M"].awarded_total == Decimal("40.0000")


def test_winner_values_are_kept_apart_per_currency_and_skip_incomplete_rows() -> None:
    rows = [
        ("Acme", "EUR", Decimal("100.5")),
        ("Acme", "USD", Decimal("50")),
        ("Acme", "EUR", Decimal("20")),
        ("Acme", None, Decimal("999")),
        (None, "EUR", Decimal("1")),
        ("Beta", "EUR", None),
    ]
    totals = winner_totals(rows)
    assert totals == {"Acme": {"EUR": Decimal("120.5000"), "USD": Decimal("50.0000")}}


def test_month_of_is_zero_padded() -> None:
    assert month_of(date(2026, 3, 1)) == "2026-03"
