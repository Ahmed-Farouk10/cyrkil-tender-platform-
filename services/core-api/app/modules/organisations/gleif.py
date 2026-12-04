"""GLEIF, the official keyless LEI registry: name search and one record. The only outbound call in this module.

The host is pinned in rules.py and every URL is built from constants and a validated LEI, so input never chooses the host.
Ten seconds per try, one retry on a network error or a 5xx, and a 404 means "not found", not an error.
"""

from typing import Any

import httpx

from app.modules.organisations.rules import GLEIF_SEARCH_URL, GleifCandidate, parse_fuzzy_completions, record_url

_TIMEOUT_SECONDS = 10.0
_ATTEMPTS = 2


class GleifUnavailable(Exception):
    """GLEIF did not answer usefully after the retry. The caller maps it to a retryable error."""


class GleifClient:
    def __init__(self, client: httpx.AsyncClient | None = None) -> None:
        self._client = client or httpx.AsyncClient(timeout=_TIMEOUT_SECONDS, headers={"Accept": "application/vnd.api+json"})

    async def _get_json(self, url: str, params: dict[str, str] | None = None) -> dict[str, Any] | None:
        for attempt in range(_ATTEMPTS):
            try:
                response = await self._client.get(url, params=params)
            except httpx.TransportError:
                if attempt == _ATTEMPTS - 1:
                    raise GleifUnavailable("GLEIF did not answer") from None
                continue
            if response.status_code == 404:
                return None
            if response.status_code >= 500:
                if attempt == _ATTEMPTS - 1:
                    raise GleifUnavailable(f"GLEIF answered with status {response.status_code}")
                continue
            if response.status_code >= 300:
                raise GleifUnavailable(f"GLEIF refused the request with status {response.status_code}")
            try:
                payload = response.json()
            except ValueError as exc:
                raise GleifUnavailable("GLEIF answered with something that is not JSON") from exc
            return payload if isinstance(payload, dict) else None
        return None

    async def search(self, name: str) -> list[GleifCandidate]:
        payload = await self._get_json(GLEIF_SEARCH_URL, {"field": "entity.legalName", "q": name})
        return parse_fuzzy_completions(payload or {})

    async def record(self, lei: str) -> dict[str, Any] | None:
        """The lei-record payload, or None when GLEIF does not know the LEI."""
        return await self._get_json(record_url(lei))
