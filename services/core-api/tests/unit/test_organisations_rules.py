"""Company rules: GLEIF parsing against a saved live response, name matching edges, the outcome suggestion and win rates."""

import json
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest

from app.modules.organisations.rules import (
    ConfirmedOutcome,
    GleifRecordError,
    best_name_match,
    expiry_state,
    match_name,
    normalize_name,
    parse_fuzzy_completions,
    parse_gleif_record,
    record_url,
    suggest_outcome,
    win_rates,
)

FIXTURES = Path(__file__).parent / "fixtures"


def _fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def test_normalize_drops_accents_punctuation_and_legal_suffixes() -> None:
    assert normalize_name("ABB Ltd") == "abb"
    assert normalize_name("ABB Limited") == "abb"
    assert normalize_name("Schneider Electric SE") == "schneider electric"
    assert normalize_name("Müller & Söhne GmbH") == "muller sohne"
    assert normalize_name("The Alstom Holdings") == "alstom holdings"  # only the leading article goes
    assert normalize_name("Alstom Company") == "alstom"  # a trailing legal suffix does
    assert normalize_name("Ltd") == ""


def test_name_match_edges() -> None:
    assert match_name("ABB Ltd", "ABB Limited").kind == "EXACT"
    assert match_name("Siemens AG", "Siemens").kind == "EXACT"
    assert match_name("Alstom", "Alstom Transport Holdings") is None
    assert match_name("Ltd", "Ltd") is None  # empty after normalising never matches
    near = match_name("Schneider Electric", "Schneider Electrics")
    assert near is not None and near.kind == "POSSIBLE" and near.score < 1.0


def test_best_name_match_prefers_an_exact_match() -> None:
    names, match = best_name_match(["Schneider Electrics", "Schneider Electric SE"], "Schneider Electric")
    assert names == "Schneider Electric SE"
    assert match.kind == "EXACT"


def test_suggestion_won_lost_and_no_award() -> None:
    own = ["CYRKIL Pumps SAS"]
    won = suggest_outcome("Cyrkil Pumps", own)
    assert (won.outcome, won.match_kind, won.matched_name) == ("WON", "EXACT", "CYRKIL Pumps SAS")
    assert suggest_outcome("Other Maker Ltd", own).outcome == "LOST"
    assert suggest_outcome(None, own).outcome == "NO_AWARD"
    assert suggest_outcome("   ", own).outcome == "NO_AWARD"
    possible = suggest_outcome("CYRKIL Pump", own)
    assert (possible.outcome, possible.match_kind) == ("WON", "POSSIBLE")


def test_win_rate_is_wins_over_wins_plus_losses_and_hides_small_samples() -> None:
    rows = [
        ConfirmedOutcome("Buyer A", "42", "FR", "WON"),
        ConfirmedOutcome("Buyer A", "42", "FR", "LOST"),
        ConfirmedOutcome("Buyer A", "42", "FR", "LOST"),
        ConfirmedOutcome("Buyer A", "42", "FR", "NO_AWARD"),
        ConfirmedOutcome("Buyer A", "42", "FR", "NO_AWARD"),
        ConfirmedOutcome("Buyer B", "31", "DE", "WON"),
        ConfirmedOutcome("Buyer B", "31", "DE", "WON"),
        ConfirmedOutcome("Buyer C", "99", "IT", "NO_AWARD"),
    ]
    by_buyer = {row.key: row for row in win_rates(rows, "buyer")}
    # NO_AWARD does not move the rate: 1 win of 3 wins plus losses.
    assert by_buyer["Buyer A"].rate == Decimal("0.3333")
    assert (by_buyer["Buyer A"].wins, by_buyer["Buyer A"].confirmed) == (1, 3)
    assert by_buyer["Buyer B"].rate is None  # two outcomes: not enough to show a rate
    assert (by_buyer["Buyer B"].wins, by_buyer["Buyer B"].confirmed) == (2, 2)
    assert "Buyer C" not in by_buyer  # only NO_AWARD: neither a win nor a loss, so no row
    assert {row.key for row in win_rates(rows, "cpv_division")} == {"42", "31"}
    assert {row.key for row in win_rates(rows, "country")} == {"FR", "DE"}


def test_win_rate_with_only_no_award_outcomes_shows_no_rate() -> None:
    rows = [ConfirmedOutcome("Buyer A", "42", "FR", "NO_AWARD") for _ in range(5)]
    assert win_rates(rows, "buyer") == []


def test_expiry_windows_match_supplier_qualification() -> None:
    today = date(2026, 12, 4)
    assert expiry_state(date(2026, 12, 3), today) == "EXPIRED"
    assert expiry_state(date(2027, 1, 20), today) == "EXPIRING_SOON"  # 47 days
    assert expiry_state(date(2027, 12, 4), today) == "VALID"


def test_gleif_record_parses_to_verified_registry_facts() -> None:
    facts = parse_gleif_record(_fixture("gleif_lei_record.json"))
    by_kind = {fact.kind: fact for fact in facts}
    url = record_url("969500A1YF1XUYYXS284")
    assert by_kind["LEGAL_NAME"].value == "SCHNEIDER ELECTRIC SE"
    assert by_kind["LEI"].value == "969500A1YF1XUYYXS284"
    assert by_kind["REGISTRY_NUMBER"].value == "542 048 574"
    assert by_kind["COUNTRY"].value == "FR"
    assert "Rueil-Malmaison" in by_kind["ADDRESS"].value and "92500" in by_kind["ADDRESS"].value
    assert by_kind["ENTITY_STATUS"].value == "ACTIVE"
    assert by_kind["REGISTRATION_STATUS"].value == "ISSUED"
    assert by_kind["RENEWAL_DATE"].value == "2027-09-05"
    assert all(fact.source_url == url for fact in facts)
    assert url == "https://api.gleif.org/api/v1/lei-records/969500A1YF1XUYYXS284"


def test_gleif_record_without_a_valid_lei_is_refused() -> None:
    payload = _fixture("gleif_lei_record.json")
    payload["data"]["attributes"]["lei"] = "not-an-lei"
    with pytest.raises(GleifRecordError):
        parse_gleif_record(payload)


def test_gleif_record_leaves_out_missing_fields_instead_of_guessing() -> None:
    payload = _fixture("gleif_lei_record.json")
    payload["data"]["attributes"]["registration"].pop("nextRenewalDate")
    payload["data"]["attributes"]["entity"]["legalAddress"] = {}
    kinds = {fact.kind for fact in parse_gleif_record(payload)}
    assert "RENEWAL_DATE" not in kinds
    assert "ADDRESS" not in kinds and "COUNTRY" not in kinds
    assert "LEGAL_NAME" in kinds


def test_gleif_search_keeps_one_candidate_per_lei_in_order() -> None:
    candidates = parse_fuzzy_completions(_fixture("gleif_fuzzy_search.json"))
    assert candidates[0].lei == "5493000UDDZYS8LHOI33"
    assert candidates[0].name == "Schneider Electric"
    assert len({c.lei for c in candidates}) == len(candidates)
    assert len(candidates) >= 2


def test_record_url_refuses_anything_but_an_lei() -> None:
    with pytest.raises(ValueError):
        record_url("https://evil.example/")
