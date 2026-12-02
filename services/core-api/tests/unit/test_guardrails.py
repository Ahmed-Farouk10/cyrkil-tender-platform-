"""Unit tests for core resilience guardrails, request correlation, and rate limiting."""

from uuid import UUID

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.config import settings
from app.core.middleware import RateLimitMiddleware, RequestIdMiddleware
from app.core.resilience import CircuitBreaker, CircuitOpenError, retry_with_backoff
from app.main import app


@pytest.mark.asyncio
async def test_circuit_breaker_trips_and_blocks_while_open() -> None:
    breaker = CircuitBreaker(failure_threshold=2, recovery_seconds=60.0)

    async def failing_call() -> None:
        raise RuntimeError("upstream failure")

    with pytest.raises(RuntimeError):
        await breaker.call(failing_call)
    assert breaker.state == "CLOSED"

    with pytest.raises(RuntimeError):
        await breaker.call(failing_call)
    assert breaker.state == "OPEN"

    with pytest.raises(CircuitOpenError):
        await breaker.call(failing_call)


@pytest.mark.asyncio
async def test_retry_with_backoff_retries_transient_failures() -> None:
    attempts = 0

    async def flaky_call() -> str:
        nonlocal attempts
        attempts += 1
        if attempts < 3:
            raise TimeoutError("transient timeout")
        return "ok"

    result = await retry_with_backoff(flaky_call, max_attempts=3, base_delay=0.001)
    assert result == "ok"
    assert attempts == 3


def test_healthz_returns_200_with_request_id() -> None:
    with TestClient(app) as client:
        response = client.get("/healthz")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}
        assert "X-Request-ID" in response.headers
        assert len(response.headers["X-Request-ID"]) > 0

        echoed = client.get("/healthz", headers={"X-Request-ID": "req-test-123"})
        assert echoed.status_code == 200
        assert echoed.headers["X-Request-ID"] == "req-test-123"


def test_rate_limit_middleware_returns_429_when_exceeded() -> None:
    limited_app = FastAPI()
    limited_app.add_middleware(RateLimitMiddleware, rpm=2)
    limited_app.add_middleware(RequestIdMiddleware)

    @limited_app.get("/ping")
    async def ping() -> dict[str, str]:
        return {"pong": "ok"}

    with TestClient(limited_app) as client:
        assert client.get("/ping").status_code == 200
        assert client.get("/ping").status_code == 200
        blocked = client.get("/ping")
        assert blocked.status_code == 429
        assert blocked.json() == {"detail": "Too Many Requests"}
        assert "X-Request-ID" in blocked.headers


def test_rate_limit_middleware_isolates_actors_and_bounds_keys() -> None:
    limited_app = FastAPI()
    middleware = RateLimitMiddleware(limited_app, rpm=1, max_keys=2)
    assert middleware.max_keys == 2

    bounded_app = FastAPI()
    bounded_app.add_middleware(RateLimitMiddleware, rpm=1, max_keys=2)

    @bounded_app.get("/ping")
    async def ping() -> dict[str, str]:
        return {"pong": "ok"}

    def who(actor: int) -> dict[str, str]:
        return {"X-Tenant-ID": str(UUID(int=1)), "X-Actor-ID": str(UUID(int=actor))}

    with TestClient(bounded_app) as client:
        assert client.get("/ping", headers=who(1)).status_code == 200
        assert client.get("/ping", headers=who(1)).status_code == 429
        assert client.get("/ping", headers=who(2)).status_code == 200
        # Third key evicts LRU (actor 1) so max_keys=2 is respected and actor 1 is fresh again
        assert client.get("/ping", headers=who(3)).status_code == 200
        assert client.get("/ping", headers=who(1)).status_code == 200


def test_rate_limit_is_per_actor_and_falls_back_to_ip(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "rate_limit_rpm", 2)
    limited_app = FastAPI()
    limited_app.add_middleware(RateLimitMiddleware)

    @limited_app.get("/ping")
    async def ping() -> dict[str, str]:
        return {"pong": "ok"}

    tenant, alice, bob = str(UUID(int=1)), str(UUID(int=0xA)), str(UUID(int=0xB))
    with TestClient(limited_app) as client:

        def status(headers: dict[str, str]) -> int:
            return client.get("/ping", headers=headers).status_code

        as_alice = {"X-Tenant-ID": tenant, "X-Actor-ID": alice}
        assert [status(as_alice) for _ in range(3)] == [200, 200, 429]
        # Same IP and tenant, another actor: own bucket.
        assert status({"X-Tenant-ID": tenant, "X-Actor-ID": bob}) == 200
        # Same actor id under another tenant: own bucket.
        assert status({"X-Tenant-ID": str(UUID(int=2)), "X-Actor-ID": alice}) == 200
        # Re-spelling a UUID must not mint a fresh bucket.
        assert status({"X-Tenant-ID": tenant, "X-Actor-ID": alice.upper().replace("-", "")}) == 429
        # Missing or malformed identity all shares the one IP bucket.
        assert status({}) == 200
        assert status({"X-Tenant-ID": tenant}) == 200
        assert status({"X-Tenant-ID": tenant, "X-Actor-ID": "not-a-uuid"}) == 429
