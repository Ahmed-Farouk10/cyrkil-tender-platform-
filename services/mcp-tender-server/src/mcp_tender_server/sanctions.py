"""Read-only official sanctions lookup with a labelled local trial fallback."""

from datetime import UTC, datetime
import os
from typing import Any

import httpx

# Simulated trial screening registry; never claims live EU/UN/OFAC/WB sources and never returns CLEAR.
SCREENING_REGISTRY: dict[str, dict[str, Any]] = {
    "hydroforge manufacturing gmbh": {
        "sanctions_screening_status": "NEEDS_REVIEW",
        "match_status": "NO_MATCH_IN_SIMULATED_LIST",
        "sanctions_source": "SIMULATED_TRIAL_REGISTRY",
        "simulated": True,
        "notes": "No match in simulated trial list; requires live sanctions screening before award.",
    },
    "aquacore pumps s.p.a.": {
        "sanctions_screening_status": "NEEDS_REVIEW",
        "match_status": "NO_MATCH_IN_SIMULATED_LIST",
        "sanctions_source": "SIMULATED_TRIAL_REGISTRY",
        "simulated": True,
        "notes": "No match in simulated trial list; requires live sanctions screening before award.",
    },
    "atlas hydro-maintenance sas": {
        "sanctions_screening_status": "NEEDS_REVIEW",
        "match_status": "NO_MATCH_IN_SIMULATED_LIST",
        "sanctions_source": "SIMULATED_TRIAL_REGISTRY",
        "simulated": True,
        "notes": "No match in simulated trial list; requires live sanctions screening before award.",
    },
    "eurogrid field services sarl": {
        "sanctions_screening_status": "NEEDS_REVIEW",
        "match_status": "NO_MATCH_IN_SIMULATED_LIST",
        "sanctions_source": "SIMULATED_TRIAL_REGISTRY",
        "simulated": True,
        "notes": "No match in simulated trial list; requires live sanctions screening before award.",
    },
    "delta industrial trading ltd": {
        "sanctions_screening_status": "NEEDS_REVIEW",
        "match_status": "FLAGGED_IN_SIMULATED_LIST",
        "sanctions_source": "SIMULATED_TRIAL_REGISTRY",
        "simulated": True,
        "notes": "Incomplete beneficial ownership metadata in simulated trial list; requires compliance review.",
    },
}


def _screen_simulated(entity_name: str, country: str | None = None) -> dict[str, Any]:
    """Screen an entity name against the SIMULATED local trial registry (read-only; never returns CLEAR)."""
    key = entity_name.strip().lower()
    checked_at = datetime.now(UTC).isoformat()
    match = SCREENING_REGISTRY.get(key)
    if not match:
        return {
            "entity_name": entity_name,
            "country": country,
            "sanctions_screening_status": "NEEDS_REVIEW",
            "match_status": "NO_MATCH_IN_SIMULATED_LIST",
            "sanctions_checked_at": checked_at,
            "sanctions_source": "SIMULATED_TRIAL_REGISTRY",
            "simulated": True,
            "notes": "Entity not in simulated trial list; defaults to NEEDS_REVIEW until screened via a live sanctions source.",
        }
    return {
        "entity_name": entity_name,
        "country": country,
        "sanctions_checked_at": checked_at,
        **match,
    }


def screen_entity(entity_name: str, country: str | None = None) -> dict[str, Any]:
    """Read the current official snapshots through core-api. Never records a human decision."""
    base_url = os.getenv("CORE_API_URL", "http://127.0.0.1:8000").rstrip("/")
    try:
        response = httpx.get(
            f"{base_url}/api/v1/internal/sanctions/lookup",
            params={"name": entity_name}, timeout=5, follow_redirects=False,
        )
        response.raise_for_status()
        result = response.json()
        if isinstance(result, dict) and result.get("status") in {"NEEDS_REVIEW", "NO_MATCH_FOUND", "POSSIBLE_MATCH"}:
            return {
                **result,
                "entity_name": entity_name,
                "country": country,
                "sanctions_screening_status": "NEEDS_REVIEW",
                "match_status": result["status"],
                "sanctions_checked_at": datetime.now(UTC).isoformat(),
                "sanctions_source": "OFFICIAL_SANCTIONS_LISTS",
                "simulated": False,
            }
    except (httpx.HTTPError, ValueError):
        pass
    return _screen_simulated(entity_name, country)
