"""Unit tests for read-only mcp-tender-server."""

import httpx
import pytest

from mcp_tender_server import tools
from mcp_tender_server.security import SsrfViolationError, validate_external_url
from mcp_tender_server.server import mcp


def test_only_read_only_tools_registered() -> None:
    tool_names = set(mcp._tool_manager._tools.keys())
    expected = {
        "list_tenders",
        "get_tender_notice",
        "get_tender_document",
        "get_addendum_notice",
        "lookup_hs_tariff",
        "get_source_coverage",
        "search_ted_live",
        "screen_sanctions_entity",
    }
    assert tool_names == expected


def test_trial_seed_badge_and_cpv_alignment() -> None:
    tenders = tools.list_tenders()
    assert len(tenders) == 1
    t = tenders[0]
    assert t["external_ref"] == "TED-2026-418920"
    assert t["is_simulated_seed"] is True
    assert t["seed_badge"] == "SIMULATED TRIAL SEED"
    assert t["cpv_code"] == "42122220-8"
    assert t["hs_code"] == "8413.70"
    assert "75 kW separately testable motor assemblies" in t["title"]


def test_addendum_v2_iec_ie4_and_doc_lookup() -> None:
    v2 = tools.get_addendum_notice("TED-2026-418920", version=2)
    assert "IEC 60034-30-1 IE4" in v2["required_certs"]
    doc = tools.get_tender_document("TED-2026-418920-V2-COR1")
    assert "IEC 60034-30-1 IE4" in doc["pages"]["1"]


def test_source_coverage_includes_boamp_france() -> None:
    sources = {s["source"] for s in tools.get_source_coverage()}
    assert "BOAMP (France)" in sources
    assert "TED (EU)" in sources


def test_tariff_and_sanctions_tools(monkeypatch: pytest.MonkeyPatch) -> None:
    def unavailable(url: str, **_kwargs: object) -> httpx.Response:
        raise httpx.ConnectError("Core API is offline", request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "get", unavailable)
    tariff = tools.lookup_hs_tariff("8413.70", "IT", "FR")
    assert tariff["status"] == "VERIFIED"
    assert tariff["customs_duty_rate"] == "0.0000"

    non_flagged = tools.screen_sanctions_entity("AquaCore Pumps S.p.A.", "IT")
    assert non_flagged["sanctions_screening_status"] == "NEEDS_REVIEW"
    assert non_flagged["match_status"] == "NO_MATCH_IN_SIMULATED_LIST"
    assert non_flagged["simulated"] is True
    assert non_flagged["sanctions_source"] == "SIMULATED_TRIAL_REGISTRY"

    flagged = tools.screen_sanctions_entity("Delta Industrial Trading Ltd", "CY")
    assert flagged["sanctions_screening_status"] == "NEEDS_REVIEW"
    assert flagged["simulated"] is True
    assert flagged["sanctions_source"] == "SIMULATED_TRIAL_REGISTRY"

    unknown = tools.screen_sanctions_entity("Unknown Supplier LLC")
    assert unknown["sanctions_screening_status"] == "NEEDS_REVIEW"
    assert unknown["match_status"] == "NO_MATCH_IN_SIMULATED_LIST"
    assert unknown["simulated"] is True
    assert unknown["sanctions_source"] == "SIMULATED_TRIAL_REGISTRY"


@pytest.mark.parametrize(
    "blocked_url",
    [
        "http://127.0.0.1",
        "http://169.254.169.254",
        "https://evil.example.com",
        "https://127.0.0.1/admin",
        "http://api.ted.europa.eu/v3/notices/search",
    ],
)
def test_ssrf_allowlist_rejects_disallowed_urls(blocked_url: str) -> None:
    with pytest.raises(SsrfViolationError):
        validate_external_url(blocked_url)


def test_ssrf_allowlist_allows_ted_api() -> None:
    url = "https://api.ted.europa.eu/v3/notices/search"
    assert validate_external_url(url) == url


def test_sanctions_tool_prefers_the_official_snapshot(monkeypatch: pytest.MonkeyPatch) -> None:
    def lookup(url: str, **kwargs: object) -> httpx.Response:
        assert url.endswith("/api/v1/internal/sanctions/lookup")
        assert kwargs["params"] == {"name": "Aero-Caribbean"}
        return httpx.Response(200, request=httpx.Request("GET", url), json={
            "status": "POSSIBLE_MATCH",
            "lists_checked": ["OFAC_SDN"],
            "list_dates": {"OFAC_SDN": "2026-12-05T00:00:00Z"},
            "matches": [{"list": "OFAC_SDN", "entry_id": "36", "name": "AEROCARIBBEAN AIRLINES", "score": 1}],
        })

    monkeypatch.setattr(httpx, "get", lookup)
    result = tools.screen_sanctions_entity("Aero-Caribbean")
    assert result["simulated"] is False
    assert result["sanctions_screening_status"] == "NEEDS_REVIEW"
    assert result["match_status"] == "POSSIBLE_MATCH"
    assert result["matches"][0]["entry_id"] == "36"
