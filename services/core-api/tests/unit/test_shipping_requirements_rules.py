from datetime import date
from decimal import Decimal

from app.modules.shipping_requirements.rules import (
    CostLineFacts,
    OptionFacts,
    arrival_on,
    arrives_before,
    landed_total,
    needs_review,
    origin_status,
    rank_options,
)

TODAY = date(2026, 6, 1)


def _option(option_id: str, country: str = "CN", total: str = "100", **overrides: object) -> OptionFacts:
    base = {
        "option_id": option_id,
        "origin_country": country,
        "basis": "ESTIMATE",
        "lines": (CostLineFacts(kind="FREIGHT", amount=Decimal(total)),),
        "ship_on": None,
        "transit_days": None,
        "arrival_on": None,
    }
    base.update(overrides)
    return OptionFacts(**base)  # type: ignore[arg-type]


def test_landed_total_sums_entered_lines_and_rounds_half_up() -> None:
    lines = (CostLineFacts("FREIGHT", Decimal("10.00005")), CostLineFacts("DUTY", Decimal("2")))
    assert landed_total(lines) == Decimal("12.0001")


def test_landed_total_of_no_lines_is_zero() -> None:
    assert landed_total(()) == Decimal("0.0000")


def test_origin_without_a_recorded_rule_is_not_published_never_guessed() -> None:
    assert origin_status("CN", {}) == "NOT_PUBLISHED"


def test_origin_status_follows_the_recorded_rule() -> None:
    assert origin_status("CN", {"CN": True}) == "ELIGIBLE"
    assert origin_status("CN", {"CN": False}) == "NOT_ELIGIBLE"


def test_stored_arrival_date_wins_over_ship_date_and_transit() -> None:
    option = _option("a", arrival_on=date(2026, 7, 1), ship_on=date(2026, 6, 1), transit_days=5)
    assert arrival_on(option) == date(2026, 7, 1)


def test_arrival_is_ship_date_plus_transit_days() -> None:
    assert arrival_on(_option("a", ship_on=date(2026, 6, 1), transit_days=10)) == date(2026, 6, 11)


def test_arrival_is_unknown_without_a_stored_date_or_a_full_ship_and_transit_pair() -> None:
    assert arrival_on(_option("a", transit_days=10)) is None
    assert arrival_on(_option("a", ship_on=date(2026, 6, 1))) is None


def test_arrival_check_is_inclusive_of_the_required_date() -> None:
    assert arrives_before(date(2026, 7, 1), date(2026, 7, 1)) is True
    assert arrives_before(date(2026, 7, 2), date(2026, 7, 1)) is False


def test_arrival_check_is_unknown_when_either_date_is_missing() -> None:
    assert arrives_before(None, date(2026, 7, 1)) is None
    assert arrives_before(date(2026, 7, 1), None) is None


def test_only_eligible_origins_are_ranked_cheapest_first() -> None:
    options = [
        _option("dear", "CN", "300"),
        _option("cheap", "IN", "100"),
        _option("unknown", "BR", "1"),
        _option("barred", "RU", "5"),
    ]
    rows = {r.option_id: r for r in rank_options(options, {"CN": True, "IN": True, "RU": False}, None)}
    assert (rows["cheap"].rank, rows["dear"].rank) == (1, 2)
    assert rows["unknown"].rank is None and rows["unknown"].origin_status == "NOT_PUBLISHED"
    assert rows["barred"].rank is None and rows["barred"].origin_status == "NOT_ELIGIBLE"


def test_ties_are_broken_by_option_id_so_ranking_is_stable() -> None:
    options = [_option("z", "CN", "50"), _option("a", "CN", "50")]
    rows = {r.option_id: r for r in rank_options(options, {"CN": True}, None)}
    assert (rows["a"].rank, rows["z"].rank) == (1, 2)


def test_option_arriving_after_the_required_date_is_still_ranked_with_the_flag() -> None:
    option = _option("late", "CN", "10", ship_on=date(2026, 6, 1), transit_days=60)
    row = rank_options([option], {"CN": True}, date(2026, 7, 1))[0]
    assert row.rank == 1
    assert row.arrives_before_required is False


def test_needs_review_when_never_checked_or_older_than_ninety_days() -> None:
    assert needs_review(None, TODAY) is True
    assert needs_review(date(2026, 3, 3), TODAY) is False  # 90 days ago
    assert needs_review(date(2026, 3, 2), TODAY) is True  # 91 days ago
