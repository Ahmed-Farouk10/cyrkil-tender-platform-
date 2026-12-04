from decimal import Decimal

import pytest

from app.modules.sector_fields.rules import SectorFigure, extract_sector_fields


@pytest.mark.parametrize(
    ("quote", "field", "value", "unit"),
    [
        ("1 250,5 kW", "POWER_MW", "1.2505", "MW"),
        ("1,250.5 kW", "POWER_MW", "1.2505", "MW"),
        ("1\u202f250\u00a0kW", "POWER_MW", "1.2500", "MW"),
        ("2.34565 MW", "POWER_MW", "2.3457", "MW"),
        ("0,125 MW", "POWER_MW", "0.1250", "MW"),
        ("22,5 kV", "VOLTAGE_KV", "22.5000", "kV"),
        ("415 V", "VOLTAGE_KV", "0.4150", "kV"),
        ("1\u00a0250 m³/h", "FLOW_M3H", "1250.0000", "m³/h"),
        ("500 m3 / h", "FLOW_M3H", "500.0000", "m³/h"),
        ("Head: 30 m", "HEAD_M", "30.0000", "m"),
        ("30 m of head", "HEAD_M", "30.0000", "m"),
        ("Hauteur manométrique de 12,5 m", "HEAD_M", "12.5000", "m"),
        ("HMT = 42 m", "HEAD_M", "42.0000", "m"),
        ("12 m de hauteur manométrique", "HEAD_M", "12.0000", "m"),
        ("1 tonne", "QUANTITY_TONNES", "1.0000", "t"),
        ("2.5 tonnes", "QUANTITY_TONNES", "2.5000", "t"),
        ("1,250 t", "QUANTITY_TONNES", "1250.0000", "t"),
        ("1 unit", "UNITS_COUNT", "1.0000", "units"),
        ("2 units", "UNITS_COUNT", "2.0000", "units"),
        ("1 unité", "UNITS_COUNT", "1.0000", "units"),
        ("1 250 unités", "UNITS_COUNT", "1250.0000", "units"),
    ],
)
def test_extracts_exact_bilingual_figures(quote: str, field: str, value: str, unit: str) -> None:
    assert extract_sector_fields({3: f"Minimum : {quote}; see the technical table."}) == [
        SectorFigure(field, Decimal(value), unit, 3, quote)
    ]


@pytest.mark.parametrize(
    "text",
    [
        "Closing date 2026-12-05; date limite 05/12/2026.",
        "2026-12-05 MW; 05/12/2026 V; 05.12.2026 t",
        "Clause 2.4; Article 3.1; paragraphe 5.6.7.",
        "Clause 2.4 V; § 1.5 MW; Section 1.2.3 units",
        "Phone: +33 (0)1 55 43 21 00; Tél. : 01 23 45 67 89",
        "Contact +33 123 456 789 V; contact 555-123-4567 units",
        "2 m of pipe; 20 m headquarters; 150 kg; 3 m3; 7 L/s; 5 tons",
        "8 kWh; 1 mW; 10 t/m³; 50 t / m²; 20 kVA",
        "2,4,50 kW; 2 25 units; 3.5 units; 100000000000000 MW",
        "-80 V; 5 kWatt; A400V",
    ],
)
def test_ignores_other_numbers(text: str) -> None:
    assert extract_sector_fields({1: text}) == []


def test_preserves_page_and_deduplicates_only_the_same_page_and_quote() -> None:
    figures = extract_sector_fields({4: "10 MW", 2: "Required power: 10 MW\nAlternatives: 12 MW or 10 MW"})
    assert [(row.page, row.verbatim_quote) for row in figures] == [(2, "10 MW"), (2, "12 MW"), (4, "10 MW")]
    assert extract_sector_fields({1: "10", 2: "MW"}) == []
