"""Parsers for the publishers' CSV and XML downloads."""

import csv
import io
from collections import defaultdict
from datetime import date
from xml.etree import ElementTree as ET

from app.modules.sanctions.rules import Entry

OFAC_EXPORTS = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports"
UN_XML = "https://scsanctions.un.org/resources/xml/en/name/consolidated.xml"
# The EU Data Portal publishes the token as part of its public download URL.
EU_XML = "https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw"  # gitleaks:allow


def _value(value: str) -> str:
    value = value.strip()
    return "" if value.casefold() in {"-0-", "na", "n/a"} else value


def _date(value: str) -> date | None:
    return date.fromisoformat(value[:10]) if value else None


def _csv(data: bytes, widths: set[int]) -> list[list[str]]:
    rows = [
        [_value(value) for value in row]
        for row in csv.reader(io.StringIO(data.decode("utf-8-sig")), strict=True)
        if row
    ]
    if rows and rows[-1] == ["\x1a"]:
        rows.pop()
    if not rows or any(len(row) not in widths or not row[0].isdigit() for row in rows):
        raise ValueError("Unexpected OFAC CSV layout")
    return rows


def parse_ofac(sdn: bytes, alt: bytes, add: bytes) -> list[Entry]:
    aliases: dict[str, list[str]] = defaultdict(list)
    countries: dict[str, str] = {}
    for entry_id, _, _, name, *_ in _csv(alt, {5}):
        if name:
            aliases[entry_id].append(name)
    for entry_id, _, _, _, country, *_ in _csv(add, {6}):
        if country:
            countries.setdefault(entry_id, country)
    return [
        Entry(entry_id, name, tuple(dict.fromkeys(aliases[entry_id])),
              "individual" if kind == "individual" else "entity", countries.get(entry_id), program)
        for entry_id, name, kind, program, *_ in _csv(sdn, {12})
    ]


def _xml(data: bytes, root_tag: str) -> ET.Element:
    if b"<!DOCTYPE" in data or b"<!ENTITY" in data:
        raise ValueError("Unexpected XML declarations")
    root = ET.fromstring(data)
    if root.tag != root_tag:
        raise ValueError("Unexpected XML root")
    return root


def parse_un(data: bytes) -> list[Entry]:
    root = _xml(data, "CONSOLIDATED_LIST")
    entries = []
    for group, category in (("INDIVIDUALS", "INDIVIDUAL"), ("ENTITIES", "ENTITY")):
        for row in root.findall(f"./{group}/{category}"):
            name = " ".join(
                text for ordinal in ("FIRST", "SECOND", "THIRD", "FOURTH")
                if (text := _value(row.findtext(f"{ordinal}_NAME", "")))
            )
            aliases = [
                alias for cell in row.findall(f"./{category}_ALIAS/ALIAS_NAME")
                if (alias := _value(cell.text or ""))
            ]
            original = _value(row.findtext("NAME_ORIGINAL_SCRIPT", ""))
            if original:
                aliases.append(original)
            country = _value(row.findtext(f"./{category}_ADDRESS/COUNTRY", "")) or _value(row.findtext("./NATIONALITY/VALUE", ""))
            entries.append(Entry(
                row.findtext("REFERENCE_NUMBER", "").strip(), name, tuple(dict.fromkeys(aliases)),
                "individual" if category == "INDIVIDUAL" else "entity", country or None,
                _value(row.findtext("UN_LIST_TYPE", "")), _date(_value(row.findtext("LISTED_ON", ""))),
            ))
    return entries


_EU_NAMESPACE = {"fsf": "http://eu.europa.ec/fpi/fsd/export"}


def parse_eu(data: bytes) -> list[Entry]:
    root = _xml(data, "{http://eu.europa.ec/fpi/fsd/export}export")
    entries = []
    for row in root.findall("fsf:sanctionEntity", _EU_NAMESPACE):
        subject = row.find("fsf:subjectType", _EU_NAMESPACE)
        if subject is None or subject.get("code") not in {"person", "enterprise"}:
            raise ValueError("Unexpected EU subject type")
        names = list(dict.fromkeys(
            name for alias in row.findall("fsf:nameAlias", _EU_NAMESPACE)
            if (name := _value(alias.get("wholeName", "")))
        ))
        if not names:
            raise ValueError("Missing EU name")
        regulations = row.findall("fsf:regulation", _EU_NAMESPACE)
        codes = dict.fromkeys(code for item in regulations if (code := item.get("programme")))
        dates = [_date(raw) for item in regulations if (raw := item.get("entryIntoForceDate"))]
        locations = row.findall("fsf:address", _EU_NAMESPACE) + row.findall("fsf:citizenship", _EU_NAMESPACE)
        country = next((country for item in locations if (country := _value(item.get("countryDescription", "")))), None)
        entries.append(Entry(
            row.get("euReferenceNumber", "") or row.get("logicalId", ""), names[0], tuple(names[1:]),
            "individual" if subject.get("code") == "person" else "entity", country,
            ", ".join(codes), min((day for day in dates if day is not None), default=None),
        ))
    return entries
