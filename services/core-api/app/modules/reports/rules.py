"""Pure rules of the executive brief: Typst escaping, citation checks, exact bar charts, fingerprint. No I/O."""

import hashlib
import json
from datetime import datetime
from decimal import Decimal
from xml.sax.saxutils import escape as xml_escape
from zoneinfo import ZoneInfo

from app.modules.reports.schemas import BriefDocument, Chart

# Every ASCII punctuation mark: a backslash makes Typst read it as plain text, never as markup or code.
_TYPST_PUNCTUATION = frozenset('!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~')


def typst_escape(text: str) -> str:
    """Text as Typst markup that prints it verbatim."""
    return "".join("\\" + char if char in _TYPST_PUNCTUATION else char for char in text)


def typst_string(text: str) -> str:
    """Text as a Typst string literal (code context), printed as-is by the compiler."""
    body = text.replace("\\", "\\\\").replace('"', '\\"').replace("\r", "\\r").replace("\n", "\\n")
    return f'"{body}"'


def cited_refs(doc: BriefDocument) -> list[str]:
    """Every reference used by the SWOT or the compliance table, in order of use."""
    used = [item.ref for group in (doc.swot.strengths, doc.swot.weaknesses, doc.swot.opportunities, doc.swot.threats) for item in group]
    used += [row.evidence_ref for row in doc.compliance if row.evidence_ref is not None]
    return used


def unknown_refs(doc: BriefDocument) -> list[str]:
    known = {reference.ref for reference in doc.references}
    return sorted({ref for ref in cited_refs(doc) if ref not in known})


def duplicate_refs(doc: BriefDocument) -> list[str]:
    seen: set[str] = set()
    duplicates: set[str] = set()
    for reference in doc.references:
        if reference.ref in seen:
            duplicates.add(reference.ref)
        seen.add(reference.ref)
    return sorted(duplicates)


def reference_numbers(doc: BriefDocument) -> dict[str, int]:
    """The [n] shown in the text for each reference, numbered in the order the caller listed them."""
    return {reference.ref: number for number, reference in enumerate(doc.references, start=1)}


def canonical_json(doc: BriefDocument) -> bytes:
    """Sorted keys and no spaces, so the same brief always gives the same bytes."""
    payload = doc.model_dump(mode="json")
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def brief_sha256(doc: BriefDocument) -> str:
    return hashlib.sha256(canonical_json(doc)).hexdigest()


def local_clock(instant: datetime, zone: str) -> str:
    """'YYYY-MM-DD HH:MM (Zone)' in the given IANA zone. The zone is checked by the schema."""
    return f"{instant.astimezone(ZoneInfo(zone)):%Y-%m-%d %H:%M} ({zone})"


def _format_amount(value: Decimal) -> str:
    return format(value, "f")


def bar_chart_svg(chart: Chart) -> str:
    """A horizontal bar chart. Each value is printed exactly as its Decimal string."""
    row_height = 40
    bar_area = 340
    width = 520
    top = 8
    height = top + row_height * len(chart.bars) + 8
    largest = max((bar.value for bar in chart.bars), default=Decimal(0))
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}">',
    ]
    for index, bar in enumerate(chart.bars):
        y = top + index * row_height
        length = 0.0 if largest == 0 else float(bar.value / largest) * bar_area
        value_text = f"{_format_amount(bar.value)} {chart.unit}"
        parts.append(
            f'<text x="0" y="{y + 12}" font-size="12" fill="#1d2433">{xml_escape(bar.label)}</text>'
            f'<rect x="0" y="{y + 18}" width="{length:.2f}" height="14" fill="#1d3f7a"/>'
            f'<text x="{length + 6:.2f}" y="{y + 30}" font-size="12" fill="#1d2433">{xml_escape(value_text)}</text>'
        )
    parts.append("</svg>")
    return "".join(parts)
