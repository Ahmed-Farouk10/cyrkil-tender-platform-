"""Extract technical figures from the stored text of one page at a time."""

import re
from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from typing import Literal

SectorField = Literal["POWER_MW", "VOLTAGE_KV", "FLOW_M3H", "HEAD_M", "QUANTITY_TONNES", "UNITS_COUNT"]

_SPACE = r"[ \t\u00a0\u202f]"
# Capture the complete numeric token before validating grouping. Never retry from a suffix of a
# malformed number, an identifier, or a date. Horizontal spaces are significant in French grouping.
_NUMBER = rf"(?<![\w.,/+\-−])(?P<number>[0-9]+(?:(?:[.,]|{_SPACE}+)[0-9]+)*)"
_GAP = rf"{_SPACE}*"
_EN = re.compile(r"[1-9][0-9]{0,2}(?:,[0-9]{3})+(?:\.[0-9]+)?")
_FR = re.compile(rf"[1-9][0-9]{{0,2}}(?:{_SPACE}[0-9]{{3}})+(?:[,.][0-9]+)?")
_PLAIN = re.compile(r"[0-9]+(?:[.,][0-9]+)?")
_NON_MEASURE_PREFIX = re.compile(
    r"(?:\b(?:article|clause|section|paragraph|paragraphe)|\u00a7)\s*$"
    r"|(?:\b(?:phone|tel|t\u00e9l(?:\u00e9phone)?|fax)\.?\s*:?|\+[0-9]|[0-9][.,/+-])"
    r"[+()0-9 .-]*\s+$",
    re.IGNORECASE,
)
_HEAD = r"(?:head|hauteur(?:\s+manométrique)?|HMT)"
_FLAG = re.IGNORECASE
_MEASURE = re.compile(
    rf"{_NUMBER}{_GAP}(?P<unit>MW|kW|kV|V|m[³3]{_GAP}/{_GAP}h|tonnes?|t|units?|unités?)(?![\w³²]|{_GAP}/)",
    _FLAG,
)
_HEAD_BEFORE = re.compile(
    rf"\b{_HEAD}{_GAP}(?:(?:[:=]|of\b|de\b){_GAP})?{_NUMBER}{_GAP}m(?![\w³²]|{_GAP}/)", _FLAG
)
_HEAD_AFTER = re.compile(
    rf"{_NUMBER}{_GAP}m{_SPACE}+(?:(?:of|de){_SPACE}+)?{_HEAD}\b", _FLAG
)
_UNITS: dict[str, tuple[SectorField, str, Decimal]] = {
    "mw": ("POWER_MW", "MW", Decimal(1)),
    "kw": ("POWER_MW", "MW", Decimal("0.001")),
    "kv": ("VOLTAGE_KV", "kV", Decimal(1)),
    "v": ("VOLTAGE_KV", "kV", Decimal("0.001")),
    "m³/h": ("FLOW_M3H", "m³/h", Decimal(1)),
    "m3/h": ("FLOW_M3H", "m³/h", Decimal(1)),
    "m": ("HEAD_M", "m", Decimal(1)),
    "tonne": ("QUANTITY_TONNES", "t", Decimal(1)),
    "tonnes": ("QUANTITY_TONNES", "t", Decimal(1)),
    "t": ("QUANTITY_TONNES", "t", Decimal(1)),
    "unit": ("UNITS_COUNT", "units", Decimal(1)),
    "units": ("UNITS_COUNT", "units", Decimal(1)),
    "unité": ("UNITS_COUNT", "units", Decimal(1)),
    "unités": ("UNITS_COUNT", "units", Decimal(1)),
}


@dataclass(frozen=True)
class SectorFigure:
    field: SectorField
    value: Decimal
    unit: str
    page: int
    verbatim_quote: str


def _decimal(token: str) -> Decimal | None:
    # A lone comma with a three-digit group takes the English thousands interpretation.
    if len(token) > 40:
        return None
    if _EN.fullmatch(token):
        return Decimal(token.replace(",", ""))
    if _FR.fullmatch(token):
        return Decimal(re.sub(_SPACE, "", token).replace(",", "."))
    if _PLAIN.fullmatch(token):
        return Decimal(token.replace(",", "."))
    return None


def extract_sector_fields(pages: Mapping[int, str]) -> list[SectorFigure]:
    """Return unique page/quote matches in source order, with values at storage precision."""
    found: dict[SectorFigure, None] = {}
    for page, text in sorted(pages.items()):
        for line in text.splitlines():
            matches = sorted(
                (match for rule in (_MEASURE, _HEAD_BEFORE, _HEAD_AFTER) for match in rule.finditer(line)),
                key=lambda match: match.start(),
            )
            for match in matches:
                prefix = line[max(0, match.start() - 100):match.start()]
                if _NON_MEASURE_PREFIX.search(prefix):
                    continue
                value = _decimal(match["number"])
                if value is None or value >= Decimal("1e17"):
                    continue
                raw_unit = match.groupdict().get("unit", "m")
                if raw_unit == "mW":
                    continue
                unit = re.sub(_SPACE, "", raw_unit.casefold())
                field, canonical_unit, factor = _UNITS[unit]
                if field == "UNITS_COUNT" and value != value.to_integral_value():
                    continue
                normalized = (value * factor).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
                if normalized < Decimal("1e14"):
                    found[SectorFigure(field, normalized, canonical_unit, page, match[0])] = None
    return list(found)
