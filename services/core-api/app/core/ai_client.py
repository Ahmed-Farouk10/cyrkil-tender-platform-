"""Resilient async HTTP client for communicating with the isolated ai-worker sidecar."""

import os
from typing import Any

import httpx

from app.core.resilience import (
    CircuitBreaker,
    build_http_timeout,
    retry_with_backoff,
)


class _RetryableServerError(httpx.HTTPStatusError):
    """Internal marker for 5xx responses that should be retried."""


class AiWorkerClient:
    """Async client for ai-worker endpoints protected by retry and circuit breaker."""

    def __init__(
        self,
        base_url: str | None = None,
        circuit_breaker: CircuitBreaker | None = None,
        timeout_seconds: float | None = None,
        max_attempts: int = 3,
    ) -> None:
        self.base_url = (
            base_url or os.getenv("AI_WORKER_URL", "http://localhost:8001")
        ).rstrip("/")
        self.circuit_breaker = circuit_breaker or CircuitBreaker()
        self.timeout_seconds = timeout_seconds
        self.max_attempts = max_attempts

    async def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        url = f"{self.base_url}{path}"
        timeout = build_http_timeout(self.timeout_seconds)

        async def _attempt() -> httpx.Response:
            async with httpx.AsyncClient(timeout=timeout) as client:
                response = await client.post(url, json=payload)
            if response.status_code >= 500:
                raise _RetryableServerError(
                    f"AI worker returned {response.status_code}",
                    request=response.request,
                    response=response,
                )
            return response

        async def _guarded() -> httpx.Response:
            return await retry_with_backoff(
                _attempt,
                max_attempts=self.max_attempts,
                retry_exceptions=(
                    httpx.TransportError,
                    httpx.TimeoutException,
                    _RetryableServerError,
                ),
            )

        response = await self.circuit_breaker.call(_guarded)
        response.raise_for_status()
        return response.json()

    async def healthz(self) -> dict[str, Any]:
        """GET /healthz on the sidecar: one attempt, no breaker, since a probe must report state."""
        async with httpx.AsyncClient(timeout=build_http_timeout(self.timeout_seconds)) as client:
            response = await client.get(f"{self.base_url}/healthz")
        response.raise_for_status()
        return response.json()

    async def extract_clauses(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Call POST /extract/clauses on the ai-worker sidecar."""
        return await self._post("/extract/clauses", payload)

    async def match_hs_code(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Call POST /extract/hs-match on the ai-worker sidecar."""
        return await self._post("/extract/hs-match", payload)

    async def translate(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Call POST /translate on the ai-worker sidecar."""
        return await self._post("/translate", payload)

    async def embed(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Call POST /embed on the ai-worker sidecar: one 768-dimension vector per text."""
        return await self._post("/embed", payload)

    async def ask_documents(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Call POST /ask-documents on the ai-worker sidecar: claims with quotes, from the given passages only."""
        return await self._post("/ask-documents", payload)

    async def extract_bid_inputs(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Call POST /extract/bid-inputs on the ai-worker sidecar: proposed bid inputs, from the given passages only."""
        return await self._post("/extract/bid-inputs", payload)
