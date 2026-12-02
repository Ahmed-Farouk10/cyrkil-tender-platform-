"""Read-only tool implementations for mcp-tender-server."""

import json
from pathlib import Path
from typing import Any

from mcp_tender_server.sanctions import screen_entity
from mcp_tender_server.tariffs import lookup_tariff
from mcp_tender_server.ted_client import search_ted_notices

FIXTURES_PATH = Path(__file__).parent / "fixtures" / "ted_trial_seed.json"

SOURCE_COVERAGE = [
    {
        "source": "TED (EU)",
        "country_scope": "EU/EEA (27+ countries)",
        "connector_mode": "Official eForms API v3 + Trial Seed",
        "coverage_level": "FULL_STRUCTURED",
        "last_updated_utc": "2026-12-01T10:30:00Z",
    },
    {
        "source": "BOAMP (France)",
        "country_scope": "France (National & Municipal)",
        "connector_mode": "Official OpenDataSoft API",
        "coverage_level": "HIGH_STRUCTURED",
        "last_updated_utc": "2026-12-01T08:00:00Z",
    },
    {
        "source": "UNGM",
        "country_scope": "Global (UN Agencies)",
        "connector_mode": "Public Notice Feed / Adapter",
        "coverage_level": "MEDIUM_STRUCTURED",
        "last_updated_utc": "2026-11-30T18:00:00Z",
    },
    {
        "source": "SAM.gov",
        "country_scope": "United States (Federal)",
        "connector_mode": "Official Opportunities API",
        "coverage_level": "FULL_STRUCTURED",
        "last_updated_utc": "2026-12-01T06:00:00Z",
    },
    {
        "source": "World Bank",
        "country_scope": "Global (MDB Projects)",
        "connector_mode": "Official Procurement API",
        "coverage_level": "HIGH_STRUCTURED",
        "last_updated_utc": "2026-11-29T12:00:00Z",
    },
    {
        "source": "Etimad",
        "country_scope": "Saudi Arabia",
        "connector_mode": "BYOT (Authorized User Upload Only)",
        "coverage_level": "RESTRICTED_BYOT",
        "last_updated_utc": None,
    },
]


def _load_fixtures() -> dict[str, Any]:
    return json.loads(FIXTURES_PATH.read_text(encoding="utf-8"))


def list_tenders(
    source: str | None = None,
    country: str | None = None,
    sector: str | None = None,
) -> list[dict[str, Any]]:
    """List available read-only tender notices from fixtures."""
    data = _load_fixtures()
    results = []
    for t in data["tenders"]:
        if source and t["source_portal"].lower() != source.strip().lower():
            continue
        if country and t["buyer_country"].lower() != country.strip().lower():
            continue
        if sector and sector.strip().lower() not in t["sector_code"].lower():
            continue
        results.append(
            {
                "external_ref": t["external_ref"],
                "source_portal": t["source_portal"],
                "is_simulated_seed": t["is_simulated_seed"],
                "seed_badge": t["seed_badge"],
                "title": t["title"],
                "buyer_name": t["buyer_name"],
                "buyer_country": t["buyer_country"],
                "cpv_code": t["cpv_code"],
                "hs_code": t["hs_code"],
            }
        )
    return results


def get_tender_notice(external_ref: str, version: int = 1) -> dict[str, Any]:
    """Retrieve a specific tender notice version."""
    data = _load_fixtures()
    for t in data["tenders"]:
        if t["external_ref"] == external_ref:
            ver = t["versions"].get(str(version))
            if not ver:
                return {"error": f"Version {version} not found for {external_ref}"}
            return {
                "external_ref": t["external_ref"],
                "source_portal": t["source_portal"],
                "is_simulated_seed": t["is_simulated_seed"],
                "seed_badge": t["seed_badge"],
                "title": t["title"],
                "buyer_name": t["buyer_name"],
                "buyer_country": t["buyer_country"],
                "cpv_code": t["cpv_code"],
                "hs_code": t["hs_code"],
                **ver,
            }
    return {"error": f"Tender {external_ref} not found"}


def get_tender_document(document_ref: str) -> dict[str, Any]:
    """Retrieve page-indexed document text by document_ref."""
    data = _load_fixtures()
    for t in data["tenders"]:
        for ver in t["versions"].values():
            doc = ver.get("document", {})
            if doc.get("document_ref") == document_ref:
                return {
                    "external_ref": t["external_ref"],
                    "version_number": ver["version_number"],
                    "seed_badge": t["seed_badge"],
                    **doc,
                }
    return {"error": f"Document {document_ref} not found"}


def get_addendum_notice(external_ref: str, version: int = 2) -> dict[str, Any]:
    """Retrieve official addendum / corrigendum details for a tender."""
    notice = get_tender_notice(external_ref, version=version)
    if "error" in notice:
        return notice
    if notice.get("change_type") != "OFFICIAL_CORRIGENDUM":
        return {"error": f"Version {version} of {external_ref} is not an addendum"}
    return notice


def lookup_hs_tariff(hs_code: str, origin_country: str, dest_country: str) -> dict[str, Any]:
    """Lookup HS customs duty and market entry requirements."""
    return lookup_tariff(hs_code, origin_country, dest_country)


def get_source_coverage() -> list[dict[str, Any]]:
    """Return procurement portal coverage including BOAMP (France)."""
    return SOURCE_COVERAGE


async def search_ted_live(query: str, limit: int = 5) -> dict[str, Any]:
    """Run live read-only query against public TED Search API v3."""
    return await search_ted_notices(query=query, limit=limit)


def screen_sanctions_entity(entity_name: str, country: str | None = None) -> dict[str, Any]:
    """Screen a supplier or local partner against a SIMULATED local trial list (never returns CLEAR)."""
    return screen_entity(entity_name=entity_name, country=country)
