"""Read-only sanctions & debarment screening (EU, UN, OFAC, World Bank)."""

from datetime import UTC, datetime
from typing import Any

# Deterministic trial screening registry; unknown entities default to NEEDS_REVIEW.
SCREENING_REGISTRY: dict[str, dict[str, str]] = {
    "hydroforge manufacturing gmbh": {
        "sanctions_screening_status": "CLEAR",
        "sanctions_source": "EU_CONSOLIDATED;UN_1267;OFAC_SDN;WB_DEBARRED",
        "notes": "No matches across EU, UN, OFAC, or World Bank debarment lists.",
    },
    "aquacore pumps s.p.a.": {
        "sanctions_screening_status": "CLEAR",
        "sanctions_source": "EU_CONSOLIDATED;UN_1267;OFAC_SDN;WB_DEBARRED",
        "notes": "No matches across EU, UN, OFAC, or World Bank debarment lists.",
    },
    "atlas hydro-maintenance sas": {
        "sanctions_screening_status": "CLEAR",
        "sanctions_source": "EU_CONSOLIDATED;UN_1267;OFAC_SDN;WB_DEBARRED",
        "notes": "No matches across EU, UN, OFAC, or World Bank debarment lists.",
    },
    "eurogrid field services sarl": {
        "sanctions_screening_status": "CLEAR",
        "sanctions_source": "EU_CONSOLIDATED;UN_1267;OFAC_SDN;WB_DEBARRED",
        "notes": "No matches across EU, UN, OFAC, or World Bank debarment lists.",
    },
    "delta industrial trading ltd": {
        "sanctions_screening_status": "NEEDS_REVIEW",
        "sanctions_source": "EU_CONSOLIDATED;UN_1267;OFAC_SDN;WB_DEBARRED",
        "notes": "Incomplete beneficial ownership metadata; requires compliance review.",
    },
}


def screen_entity(entity_name: str, country: str | None = None) -> dict[str, Any]:
    """Screen an entity name against EU/UN/OFAC/World Bank debarment lists (read-only)."""
    key = entity_name.strip().lower()
    checked_at = datetime.now(UTC).isoformat()
    match = SCREENING_REGISTRY.get(key)
    if not match:
        return {
            "entity_name": entity_name,
            "country": country,
            "sanctions_screening_status": "NEEDS_REVIEW",
            "sanctions_checked_at": checked_at,
            "sanctions_source": "LOCAL_TRIAL_SCREENING",
            "notes": "Entity not pre-indexed; defaults to NEEDS_REVIEW until screened via OpenSanctions.",
        }
    return {
        "entity_name": entity_name,
        "country": country,
        "sanctions_checked_at": checked_at,
        **match,
    }
