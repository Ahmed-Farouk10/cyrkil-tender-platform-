"""Executive brief rules: Typst escaping, citation checks, exact chart labels, strict input, the fingerprint."""

import json
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.modules.reports.rules import (
    bar_chart_svg,
    brief_sha256,
    duplicate_refs,
    local_clock,
    typst_escape,
    typst_string,
    unknown_refs,
)
from app.modules.reports.schemas import BriefDocument, Chart

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "reports"


def _raw(name: str = "brief_draft_en.json") -> dict:  # type: ignore[type-arg]
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def _doc(name: str = "brief_draft_en.json") -> BriefDocument:
    return BriefDocument.model_validate_json(json.dumps(_raw(name)))


def test_typst_escape_backslashes_every_punctuation_mark_and_keeps_letters_and_accents() -> None:
    assert typst_escape("#1 $5 *b* _i_ @x <y> [z] `c` \"q\" /s - ~ 'a' \\") == (
        r"\#1 \$5 \*b\* \_i\_ \@x \<y\> \[z\] \`c\` \"q\" \/s \- \~ \'a\' \\"
    )
    assert typst_escape("Référence déjà 12 €") == "Référence déjà 12 €"


def test_typst_string_keeps_quotes_backslashes_and_newlines_literal() -> None:
    assert typst_string('a"b\\c\nd') == '"a\\"b\\\\c\\nd"'


def test_fixture_citations_all_resolve_and_no_reference_is_listed_twice() -> None:
    doc = _doc()
    assert unknown_refs(doc) == []
    assert duplicate_refs(doc) == []


def test_a_swot_citation_without_a_reference_is_reported() -> None:
    doc = _doc()
    doc.swot.strengths[0].ref = "missing-1"
    assert unknown_refs(doc) == ["missing-1"]


def test_a_compliance_evidence_citation_without_a_reference_is_reported() -> None:
    doc = _doc()
    doc.compliance[1].evidence_ref = "gone-9"
    assert unknown_refs(doc) == ["gone-9"]


def test_a_reference_listed_twice_is_reported() -> None:
    doc = _doc()
    doc.references.append(doc.references[0].model_copy())
    assert duplicate_refs(doc) == ["doc-1"]


def test_bar_labels_are_the_exact_decimal_strings_never_float_notation() -> None:
    chart = Chart.model_validate(
        {
            "title": "Costs",
            "unit": "EUR",
            "currency": None,
            "bars": [
                {"label": "Tiny", "value": "0.00000001"},
                {"label": "Big", "value": "1E+3"},
                {"label": "Kept", "value": "64.2500"},
            ],
        }
    )
    svg = bar_chart_svg(chart)
    assert "0.00000001 EUR" in svg
    assert "1000 EUR" in svg
    assert "64.2500 EUR" in svg
    assert "e-08" not in svg and "E+" not in svg


def test_chart_svg_escapes_its_labels_so_markup_in_data_stays_text() -> None:
    chart = Chart.model_validate(
        {"title": "t", "unit": "units", "currency": None, "bars": [{"label": '<Pump & "B">', "value": "0.00"}]}
    )
    svg = bar_chart_svg(chart)
    assert "&lt;Pump &amp; \"B\"&gt;" in svg
    assert "<Pump" not in svg
    assert "0.00 units" in svg


def test_closing_time_is_shown_in_the_buyer_zone_and_the_local_zone() -> None:
    instant = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    assert local_clock(instant, "Africa/Cairo") == "2026-12-10 14:00 (Africa/Cairo)"
    assert local_clock(instant, "Europe/Paris") == "2026-12-10 13:00 (Europe/Paris)"


def test_fingerprint_is_stable_across_loads_and_changes_with_any_field() -> None:
    doc = _doc()
    fingerprint = brief_sha256(doc)
    assert len(fingerprint) == 64
    assert brief_sha256(_doc()) == fingerprint
    doc.cover.title = "Another title"
    assert brief_sha256(doc) != fingerprint


def test_the_fixture_loads_strictly() -> None:
    assert _doc("brief_approved_fr.json").language == "fr"


def test_iso_timestamps_are_accepted_on_the_path_fastapi_takes() -> None:
    # FastAPI validates the parsed JSON body in Python mode; ISO strings must still be read as datetimes.
    doc = BriefDocument.model_validate(_raw("brief_approved_fr.json"))
    assert doc.cover.approved_at is not None and doc.cover.approved_at.tzinfo is not None


def test_an_unknown_field_is_refused() -> None:
    raw = _raw()
    raw["extra"] = 1
    with pytest.raises(ValidationError):
        BriefDocument.model_validate_json(json.dumps(raw))


def test_amounts_must_be_decimal_strings_not_numbers() -> None:
    raw = _raw()
    raw["charts"][0]["bars"][0]["value"] = 1200.0
    with pytest.raises(ValidationError):
        BriefDocument.model_validate_json(json.dumps(raw))


@pytest.mark.parametrize("amount", ["-1.00", "NaN", "Infinity", "twelve"])
def test_amounts_must_be_finite_and_not_negative(amount: str) -> None:
    raw = _raw()
    raw["charts"][0]["bars"][0]["value"] = amount
    with pytest.raises(ValidationError):
        BriefDocument.model_validate_json(json.dumps(raw))


def test_a_closing_time_without_a_utc_offset_is_refused() -> None:
    raw = _raw()
    raw["cover"]["closing_utc"] = "2026-12-10T12:00:00"
    with pytest.raises(ValidationError):
        BriefDocument.model_validate_json(json.dumps(raw))


def test_a_time_zone_must_be_an_iana_name() -> None:
    raw = _raw()
    raw["cover"]["buyer_timezone"] = "Mars/Olympus"
    with pytest.raises(ValidationError):
        BriefDocument.model_validate_json(json.dumps(raw))


def test_more_than_three_charts_are_refused() -> None:
    raw = _raw()
    raw["charts"] = [raw["charts"][0]] * 4
    with pytest.raises(ValidationError):
        BriefDocument.model_validate_json(json.dumps(raw))


def test_only_english_and_french_are_accepted() -> None:
    raw = _raw()
    raw["language"] = "de"
    with pytest.raises(ValidationError):
        BriefDocument.model_validate_json(json.dumps(raw))


def test_generated_by_is_fixed_to_rules_and_defaults_when_omitted() -> None:
    raw = _raw()
    del raw["generated_by"]
    assert BriefDocument.model_validate_json(json.dumps(raw)).generated_by == "Rules, no AI model"
    raw["generated_by"] = "GPT"
    with pytest.raises(ValidationError):
        BriefDocument.model_validate_json(json.dumps(raw))
