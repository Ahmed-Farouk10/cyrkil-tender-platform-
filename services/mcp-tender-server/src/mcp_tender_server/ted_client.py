"""Live read-only client for the public TED Search API v3."""

from typing import Any

import httpx

from mcp_tender_server.security import validate_external_url

TED_SEARCH_API_URL = "https://api.ted.europa.eu/v3/notices/search"
TED_HTTP_TIMEOUT = httpx.Timeout(connect=3.0, read=8.0, write=5.0, pool=5.0)


async def search_ted_notices(query: str, limit: int = 5) -> dict[str, Any]:
    """Execute a read-only search against TED API v3."""
    safe_limit = max(1, min(limit, 20))
    payload = {
        "query": query,
        "fields": ["ND", "TI", "CY", "PD", "DT", "PC"],
        "limit": safe_limit,
    }
    try:
        target_url = validate_external_url(TED_SEARCH_API_URL)
        async with httpx.AsyncClient(timeout=TED_HTTP_TIMEOUT, follow_redirects=False) as client:
            resp = await client.post(target_url, json=payload)
            resp.raise_for_status()
            data = resp.json()
            return {
                "source": "TED_API_V3",
                "query": query,
                "status": "OK",
                "total": data.get("totalNoticeCount"),
                "notices": data.get("notices", []),
            }
    except Exception as exc:
        return {
            "source": "TED_API_V3",
            "query": query,
            "status": "UNAVAILABLE",
            "error": str(exc),
            "notices": [],
        }
