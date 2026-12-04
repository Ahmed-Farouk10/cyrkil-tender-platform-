from datetime import date
from decimal import Decimal

from app.modules.shipping_requirements.rules import (
    CostLineFacts,
    LegFacts,
    OptionFacts,
    arrival_on,
    door_to_door_days,
    entry_point,
    exit_point,
    rank_options,
    total_distance_km,
)

ELIGIBLE = {"CN": True, "IN": True, "DE": True}


def _leg(seq: int, mode: str = "SEA", frm: str = "A", to: str = "B", transit: int = 10, **overrides: object) -> LegFacts:
    base: dict[str, object] = {
        "seq": seq,
        "from_point": frm,
        "to_point": to,
        "mode": mode,
        "transit_days": transit,
        "clearance_days": None,
        "storage_days": None,
        "distance_km": None,
    }
    base.update(overrides)
    return LegFacts(**base)  # type: ignore[arg-type]


def _option(option_id: str, amount: str = "100", currency: str = "EUR", **overrides: object) -> OptionFacts:
    base: dict[str, object] = {
        "option_id": option_id,
        "origin_country": "CN",
        "basis": "ESTIMATE",
        "lines": (CostLineFacts(kind="FREIGHT", amount=Decimal(amount)),),
        "ship_on": None,
        "transit_days": None,
        "arrival_on": None,
        "currency": currency,
    }
    base.update(overrides)
    return OptionFacts(**base)  # type: ignore[arg-type]


def _rows(options: list[OptionFacts]) -> dict[str, object]:
    return {row.option_id: row for row in rank_options(options, ELIGIBLE, None)}


def test_door_to_door_sums_transit_clearance_and_storage_over_the_legs() -> None:
    legs = (
        _leg(1, transit=20, clearance_days=2),
        _leg(2, mode="ROAD", transit=3, storage_days=4),
    )
    assert door_to_door_days(legs) == 29


def test_blank_clearance_and_storage_count_as_none_entered_and_no_legs_is_unknown() -> None:
    assert door_to_door_days((_leg(1, transit=5),)) == 5
    assert door_to_door_days(()) is None


def test_option_with_legs_arrives_by_its_door_to_door_days_not_its_own_transit() -> None:
    option = _option(
        "routed",
        ship_on=date(2026, 6, 1),
        transit_days=99,
        legs=(_leg(1, transit=12), _leg(2, mode="ROAD", transit=3, clearance_days=2)),
    )
    assert arrival_on(option) == date(2026, 6, 18)


def test_option_without_legs_keeps_its_own_transit_days() -> None:
    assert arrival_on(_option("plain", ship_on=date(2026, 6, 1), transit_days=7)) == date(2026, 6, 8)


def test_exit_point_is_the_first_legs_starting_point_by_sequence() -> None:
    legs = (_leg(2, frm="Port B", to="Port C"), _leg(1, frm="Factory A", to="Port B"))
    assert exit_point(legs) == "Factory A"
    assert exit_point(()) is None


def test_entry_point_is_where_the_first_road_or_rail_leg_follows_sea_or_air() -> None:
    legs = (_leg(1, "SEA", "Factory", "Port Algiers"), _leg(2, "ROAD", "Port Algiers", "Site"))
    assert entry_point(legs) == "Port Algiers"


def test_entry_point_skips_a_road_leg_that_does_not_follow_sea_or_air() -> None:
    legs = (
        _leg(1, "ROAD", "Factory", "Border"),
        _leg(2, "SEA", "Border", "Port"),
        _leg(3, "RAIL", "Port", "Site"),
    )
    assert entry_point(legs) == "Port"


def test_entry_point_falls_back_to_the_last_destination_without_a_mode_change() -> None:
    assert entry_point((_leg(1, "SEA", "Factory", "Port"),)) == "Port"
    assert entry_point(()) is None


def test_total_distance_is_summed_only_when_every_leg_has_one() -> None:
    assert total_distance_km((_leg(1, distance_km=Decimal("120.5")), _leg(2, distance_km=Decimal("30")))) == Decimal("150.5000")
    assert total_distance_km((_leg(1, distance_km=Decimal("120")), _leg(2))) is None
    assert total_distance_km(()) is None


def test_tie_break_one_lower_landed_total_wins_whatever_the_arrival() -> None:
    cheap_late = _option("cheap", "100", ship_on=date(2026, 6, 1), transit_days=90)
    dear_early = _option("dear", "150", ship_on=date(2026, 6, 1), transit_days=5)
    rows = _rows([dear_early, cheap_late])
    assert (rows["cheap"].rank, rows["dear"].rank) == (1, 2)


def test_tie_break_two_same_cost_earlier_arrival_wins_and_unknown_arrival_is_last() -> None:
    early = _option("early", "100", ship_on=date(2026, 6, 1), transit_days=10)
    late = _option("late", "100", ship_on=date(2026, 6, 1), transit_days=16)
    unknown = _option("unknown", "100")
    rows = _rows([unknown, late, early])
    assert (rows["early"].rank, rows["late"].rank, rows["unknown"].rank) == (1, 2, 3)


def test_tie_break_three_customs_treatment_exempt_then_preferential_then_standard_then_unknown() -> None:
    options = [
        _option("unknown", "100", customs_treatment="UNKNOWN"),
        _option("standard", "100", customs_treatment="STANDARD"),
        _option("exempt", "100", customs_treatment="EXEMPT"),
        _option("preferential", "100", customs_treatment="PREFERENTIAL"),
    ]
    rows = _rows(options)
    assert [rows[k].rank for k in ("exempt", "preferential", "standard", "unknown")] == [1, 2, 3, 4]


def test_tie_break_four_same_everything_else_shorter_total_distance_wins_and_unknown_is_last() -> None:
    short = _option("short", "100", legs=(_leg(1, distance_km=Decimal("800")),))
    long = _option("long", "100", legs=(_leg(1, distance_km=Decimal("1200")),))
    unknown = _option("unknown", "100")
    rows = _rows([unknown, long, short])
    assert (rows["short"].rank, rows["long"].rank, rows["unknown"].rank) == (1, 2, 3)


def test_reason_names_the_arrival_gap_when_the_landed_cost_is_the_same() -> None:
    early = _option("early", "100", ship_on=date(2026, 6, 1), transit_days=10)
    late = _option("late", "100", ship_on=date(2026, 6, 1), transit_days=16)
    rows = _rows([late, early])
    assert rows["early"].reasons == [{"code": "SAME_COST_EARLIER_ARRIVAL", "params": {"days": 6}}]
    assert rows["late"].reasons == []


def test_reason_names_the_cost_gap_first() -> None:
    rows = _rows([_option("dear", "150.50"), _option("cheap", "100")])
    assert rows["cheap"].reasons == [{"code": "LOWER_LANDED_COST", "params": {"amount": "50.5", "currency": "EUR"}}]


def test_reason_names_the_customs_treatment_when_cost_and_arrival_match() -> None:
    rows = _rows([_option("std", "100", customs_treatment="STANDARD"), _option("exe", "100", customs_treatment="EXEMPT")])
    assert rows["exe"].reasons == [
        {"code": "CUSTOMS_TREATMENT_AHEAD", "params": {"treatment": "EXEMPT", "next_treatment": "STANDARD"}}
    ]


def test_reason_names_the_distance_gap_when_everything_before_it_matches() -> None:
    rows = _rows([
        _option("long", "100", legs=(_leg(1, distance_km=Decimal("1200")),)),
        _option("short", "100", legs=(_leg(1, distance_km=Decimal("800")),)),
    ])
    assert rows["short"].reasons == [{"code": "SHORTER_DISTANCE", "params": {"km": "400"}}]


def test_ranks_and_reasons_restart_within_each_currency() -> None:
    eur_a = _option("eur_a", "100", currency="EUR")
    eur_b = _option("eur_b", "200", currency="EUR")
    usd_only = _option("usd_only", "5000", currency="USD")
    rows = _rows([eur_b, usd_only, eur_a])
    assert (rows["eur_a"].rank, rows["eur_b"].rank, rows["usd_only"].rank) == (1, 2, 1)
    assert rows["usd_only"].reasons == []
    assert rows["eur_a"].reasons == [{"code": "LOWER_LANDED_COST", "params": {"amount": "100", "currency": "EUR"}}]


def test_mixed_currency_cost_lines_give_a_reason_code_not_a_sum() -> None:
    mixed = _option(
        "mixed",
        "100",
        lines=(CostLineFacts(kind="FREIGHT", amount=Decimal("100")), CostLineFacts(kind="DUTY", amount=Decimal("5"), currency="USD")),
    )
    row = _rows([mixed])["mixed"]
    assert row.landed_total is None
    assert row.landed_total_reason == {"code": "MIXED_CURRENCY_LINES", "params": {"option_currency": "EUR", "other_currencies": ["USD"]}}


def test_ranked_row_reports_route_facts_for_the_screen() -> None:
    option = _option(
        "routed",
        "100",
        ship_on=date(2026, 6, 1),
        legs=(
            _leg(1, "SEA", "Factory", "Port Algiers", transit=20, distance_km=Decimal("900")),
            _leg(2, "ROAD", "Port Algiers", "Site", transit=2, clearance_days=1, distance_km=Decimal("300")),
        ),
        customs_treatment="PREFERENTIAL",
    )
    row = _rows([option])["routed"]
    assert row.door_to_door_days == 23
    assert (row.exit_point, row.entry_point) == ("Factory", "Port Algiers")
    assert row.customs_treatment == "PREFERENTIAL"
    assert row.total_distance_km == Decimal("1200.0000")
    assert row.arrival_on == date(2026, 6, 24)
