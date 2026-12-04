"""OCDS 1.1 mapping: required release fields, identifiers, awards, cancellation, and what is never exported."""

import json
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest

from app.modules.ocds.rules import (
    OcdsAward,
    OcdsItem,
    OcdsTender,
    OcdsVersion,
    build_package,
    ocds_json,
    source_ocid,
)

TENDER_ID = UUID("11111111-2222-3333-4444-555555555555")
NOW = datetime(2026, 12, 4, 9, 0, tzinfo=UTC)
REQUIRED = ("ocid", "id", "date", "tag", "initiationType")


def _tender(**overrides: Any) -> OcdsTender:
    base: dict[str, Any] = {
        "id": TENDER_ID,
        "external_ref": "NOT-1",
        "source_portal": "BOAMP",
        "title": "Pumps for water stations",
        "buyer_name": "Ministry of Water",
        "buyer_country": "FR",
        "notice_status": "OPEN",
        "is_simulated_seed": False,
    }
    base.update(overrides)
    return OcdsTender(**base)


def _version(number: int = 1, items: list[OcdsItem] | None = None, **overrides: Any) -> OcdsVersion:
    base: dict[str, Any] = {
        "version_number": number,
        "change_type": "INITIAL_NOTICE" if number == 1 else "OFFICIAL_CORRIGENDUM",
        "published_at": datetime(2026, 11, number, 8, 0, tzinfo=UTC),
        "closing_at_utc": datetime(2026, 12, 20, 12, 0, tzinfo=UTC),
        "closing_time_published": True,
        "official_source_url": "https://www.boamp.fr/notice/NOT-1",
        "items": items or [],
    }
    base.update(overrides)
    return OcdsVersion(**base)


def test_every_release_has_the_required_fields() -> None:
    package = build_package(_tender(), [_version(1), _version(2)], None, NOW)
    assert package["version"] == "1.1"
    assert package["publisher"]["name"]
    assert len(package["releases"]) == 2
    for release in package["releases"]:
        for field in REQUIRED:
            assert field in release
    assert [r["tag"] for r in package["releases"]] == [["tender"], ["tenderUpdate"]]


def test_local_tender_gets_a_cyrkil_ocid_and_a_note_it_is_not_registered() -> None:
    package = build_package(_tender(), [_version(1)], None, NOW)
    assert package["releases"][0]["ocid"] == f"cyrkil-{TENDER_ID}"
    assert "not registered with the Open Contracting Partnership" in package["description"]


def test_source_that_publishes_an_ocid_keeps_it() -> None:
    tender = _tender(source_portal="DNCP_PY", external_ref="ocds-dncp-123")
    assert source_ocid(tender) == "ocds-dncp-123"
    package = build_package(tender, [_version(1)], None, NOW)
    assert package["releases"][0]["ocid"] == "ocds-dncp-123"


def test_award_is_its_own_release_with_value_and_currency() -> None:
    award = OcdsAward(
        notice_ref="AWD-9",
        winner_name="Acme Pumps",
        winner_country="DE",
        awarded_value=Decimal("125000.5000"),
        currency="EUR",
        awarded_on=date(2026, 12, 1),
    )
    package = build_package(_tender(notice_status="AWARDED"), [_version(1)], award, NOW)
    award_release = package["releases"][-1]
    assert award_release["tag"] == ["award"]
    assert award_release["awards"][0]["value"] == {"amount": Decimal("125000.5"), "currency": "EUR"}
    assert award_release["awards"][0]["suppliers"][0]["name"] == "Acme Pumps"


def test_cancelled_tender_ends_with_a_cancellation_release() -> None:
    package = build_package(_tender(notice_status="CANCELLED"), [_version(1)], None, NOW)
    assert package["releases"][-1]["tag"] == ["tenderCancellation"]
    assert package["releases"][-1]["tender"]["status"] == "cancelled"
    assert package["releases"][0]["tender"]["status"] == "cancelled"


def test_closing_time_is_published_only_when_the_source_published_it() -> None:
    hidden = build_package(_tender(), [_version(1, closing_time_published=False)], None, NOW)
    assert "tenderPeriod" not in hidden["releases"][0]["tender"]
    shown = build_package(_tender(), [_version(1)], None, NOW)
    assert shown["releases"][0]["tender"]["tenderPeriod"]["endDate"] == "2026-12-20T12:00:00+00:00"


def test_unconfirmed_ai_hs_suggestion_is_never_exported_as_a_classification() -> None:
    items = [
        OcdsItem("LOT-1", "Pump", Decimal("4"), "unit", "42122220-8", "8413.70", "AI_SUGGESTED"),
        OcdsItem("LOT-2", "Valve", None, None, None, "8481.80", "CONFIRMED"),
    ]
    package = build_package(_tender(), [_version(1, items=items)], None, NOW)
    lots = {i["id"]: i for i in package["releases"][0]["tender"]["items"]}
    assert "additionalClassifications" not in lots["LOT-1"]
    assert lots["LOT-1"]["quantity"] == Decimal("4")
    assert lots["LOT-1"]["classification"] == {"scheme": "CPV", "id": "42122220-8"}
    assert lots["LOT-2"]["additionalClassifications"] == [{"scheme": "HS", "id": "8481.80"}]


def test_simulated_seed_is_labelled_in_the_package() -> None:
    package = build_package(_tender(is_simulated_seed=True), [_version(1)], None, NOW)
    assert package["description"].startswith("SIMULATED TRIAL SEED")


def test_money_and_quantities_keep_their_exact_digits_in_the_json() -> None:
    award = OcdsAward("AWD-10", "Acme Pumps", "DE", Decimal("1234567.8901"), "EUR", date(2026, 12, 1))
    items = [OcdsItem("LOT-1", "Pump", Decimal("2.5"), "unit", None, None, "UNKNOWN")]
    package = build_package(_tender(notice_status="AWARDED"), [_version(1, items=items)], award, NOW)
    text = ocds_json(package)
    assert '"amount": 1234567.8901' in text
    assert '"quantity": 2.5' in text
    parsed = json.loads(text, parse_float=Decimal)
    assert parsed["releases"][-1]["awards"][0]["value"]["amount"] == Decimal("1234567.8901")


def test_json_writes_integral_decimals_without_exponent_and_refuses_floats() -> None:
    assert ocds_json([Decimal("4"), Decimal("1E+3"), Decimal("0.10")]) == "[4, 1000, 0.1]"
    with pytest.raises(TypeError):
        ocds_json({"amount": 0.1})
