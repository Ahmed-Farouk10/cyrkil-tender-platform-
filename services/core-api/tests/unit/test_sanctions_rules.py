from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from app.modules.sanctions.feeds import parse_eu, parse_ofac, parse_un
from app.modules.sanctions.rules import Entry, normalize_name, screen

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "sanctions"
NOW = datetime(2026, 12, 5, 12, tzinfo=UTC)


def test_ofac_csv_reads_aliases_and_addresses() -> None:
    rows = parse_ofac(*[(FIXTURES / f"{name}.CSV").read_bytes() for name in ("SDN", "ALT", "ADD")])
    by_id = {row.entry_id: row for row in rows}
    assert by_id["36"] == Entry("36", "AEROCARIBBEAN AIRLINES", ("AERO-CARIBBEAN",), "entity", "Cuba", "CUBA")
    assert by_id["2674"].kind == "individual"


def test_un_xml_reads_individuals_and_entities() -> None:
    rows = parse_un((FIXTURES / "un.xml").read_bytes())
    assert {row.kind for row in rows} == {"individual", "entity"}
    person = next(row for row in rows if row.entry_id == "SDi.007")
    assert person.name == "GEDO HAMDAN AHMED"
    assert "ABU NASHUK" in person.aliases
    assert person.listed_on == date(2026, 2, 24)


def test_eu_xml_reads_publisher_namespace_and_aliases() -> None:
    rows = parse_eu((FIXTURES / "eu.xml").read_bytes())
    assert {row.kind for row in rows} == {"individual", "entity"}
    person = next(row for row in rows if row.entry_id == "EU.27.28")
    assert person.name == "Saddam Hussein Al-Tikriti"
    assert "Abou Ali" in person.aliases
    assert person.country == "IRAQ"
    assert person.program == "IRQ"


def test_normalisation_strong_alias_and_weak_token_set_match() -> None:
    assert normalize_name("Société Générale SA") == normalize_name("Societe Generale")
    assert normalize_name("Société Générale S.A.") == normalize_name("Societe Generale")
    strong = Entry("1", "Example", ("Société Générale SA",), "entity", None, "")
    weak = Entry("2", "A B C D E F G H I", (), "entity", None, "")
    assert screen("societe generale", [("UN", strong)], {"UN": NOW}, NOW).matches[0].strength == "STRONG"
    result = screen("A B C D E F G H I J", [("UN", weak)], {"UN": NOW}, NOW)
    assert result.status == "POSSIBLE_MATCH"
    assert result.matches[0].strength == "WEAK" and result.matches[0].score == 0.9
    assert screen("A B C D E F G H X J", [("UN", weak)], {"UN": NOW}, NOW).status == "NO_MATCH_FOUND"


def test_stale_and_missing_lists_are_named_and_stale_matches_are_kept() -> None:
    entry = Entry("1", "Société Générale", (), "entity", None, "")
    old = NOW - timedelta(days=3, seconds=1)
    result = screen("Different Name", [("UN", entry)], {"UN": old}, NOW)
    assert result.status == "NEEDS_REVIEW"
    assert result.stale_lists == ["UN"] and result.unavailable_lists == ["OFAC_SDN", "EU"]
    assert result.list_dates == {"UN": old}
    assert screen("Société Générale", [("UN", entry)], {"UN": old}, NOW).status == "POSSIBLE_MATCH"
    assert screen("Different Name", [], {"UN": NOW - timedelta(days=3)}, NOW).status == "NO_MATCH_FOUND"
