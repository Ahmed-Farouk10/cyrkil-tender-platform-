"""Source status: token-protected write, merge of success and error, read for the coverage view."""

from collections.abc import AsyncIterator
from uuid import uuid4

from httpx import ASGITransport, AsyncClient
import pytest
import pytest_asyncio

from app.config import settings
from app.db.session import engine
from app.main import app

TOKEN = "test-dispatch-token"
WRITE = "/api/v1/internal/sources/status"


@pytest.fixture(autouse=True)
def token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "outbox_dispatch_token", TOKEN)
    monkeypatch.setattr(settings, "rate_limit_rpm", 10_000)


@pytest_asyncio.fixture
async def client() -> AsyncIterator[AsyncClient]:
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            yield http
    finally:
        await engine.dispose()


async def _status(client: AsyncClient, source_id: str) -> dict:
    items = (await client.get("/api/v1/sources/status")).json()["items"]
    return next(i for i in items if i["source_id"] == source_id)


@pytest.mark.asyncio
async def test_write_needs_the_token(client: AsyncClient) -> None:
    body = {"outcomes": [{"source_id": "TEST_X", "ok": True}]}
    assert (await client.post(WRITE, json=body)).status_code == 401
    assert (await client.post(WRITE, json=body, headers={"Authorization": "Bearer wrong"})).status_code == 401


@pytest.mark.asyncio
async def test_success_and_error_are_kept_side_by_side(client: AsyncClient) -> None:
    source = f"TEST_{uuid4().hex[:8].upper()}"
    auth = {"Authorization": f"Bearer {TOKEN}"}
    ok = await client.post(WRITE, headers=auth, json={"outcomes": [{"source_id": source, "ok": True, "item_count": 7}]})
    assert ok.status_code == 200 and ok.json() == {"recorded": 1}
    err = {"source_id": source, "ok": False, "error": "HTTP 503"}
    assert (await client.post(WRITE, headers=auth, json={"outcomes": [err]})).status_code == 200

    status = await _status(client, source)
    assert status["last_success_at"] and status["last_error_at"]
    assert status["last_item_count"] == 7 and status["last_error"] == "HTTP 503"

    future = {"source_id": source, "ok": True, "item_count": 2, "at": "2099-01-01T00:00:00Z"}
    assert (await client.post(WRITE, headers=auth, json={"outcomes": [future]})).status_code == 200
    assert (await _status(client, source))["last_success_at"] < "2099"  # never stamped in the future


@pytest.mark.asyncio
async def test_bad_source_id_is_rejected(client: AsyncClient) -> None:
    body = {"outcomes": [{"source_id": "https://evil.example", "ok": True}]}
    assert (await client.post(WRITE, headers={"Authorization": f"Bearer {TOKEN}"}, json=body)).status_code == 422
