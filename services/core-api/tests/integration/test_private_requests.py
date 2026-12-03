"""Private tenders on the seed tenant: created by hand, stored as a normal tender with source PRIVATE, readable through
the same tender detail endpoint. Runs against live cyrkil-postgres."""

from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient
import pytest

from app.seed.trial_seed import TENANT_CYRKIL_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401

_TENANT = {"X-Tenant-ID": str(TENANT_CYRKIL_ID)}


def _headers(actor: UUID = USER_CLAIRE_ID, key: str | None = None) -> dict[str, str]:
    return {**_TENANT, "X-Actor-ID": str(actor), "Idempotency-Key": key or f"pr-{uuid4()}"}


def _body(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "title": "Pump supply for depot",
        "buyer_name": "Depot Authority",
        "buyer_country": "FR",
        "sector_code": "electrical",
    }
    body.update(overrides)
    return body


@pytest.mark.asyncio
async def test_private_tender_is_stored_with_source_private_and_no_official_link(client: AsyncClient) -> None:
    response = await client.post("/api/v1/private-tenders", headers=_headers(), json=_body())
    assert response.status_code == 200, response.text
    created = response.json()
    assert created["source_portal"] == "PRIVATE"
    assert created["external_ref"].startswith("PRIVATE-")

    detail = await client.get(f"/api/v1/tenders/{created['tender_id']}", headers=_TENANT)
    assert detail.status_code == 200, detail.text
    assert detail.json()["title"] == "Pump supply for depot"


@pytest.mark.asyncio
async def test_private_tender_is_never_marked_as_simulated_seed(client: AsyncClient) -> None:
    created = (await client.post("/api/v1/private-tenders", headers=_headers(), json=_body())).json()
    detail = (await client.get(f"/api/v1/tenders/{created['tender_id']}", headers=_TENANT)).json()
    assert detail.get("is_simulated_seed", False) is False


@pytest.mark.asyncio
async def test_unknown_actor_cannot_create_a_private_tender(client: AsyncClient) -> None:
    response = await client.post("/api/v1/private-tenders", headers=_headers(actor=uuid4()), json=_body())
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "UNKNOWN_ACTOR"


@pytest.mark.asyncio
async def test_unknown_sector_is_refused_before_anything_is_written(client: AsyncClient) -> None:
    response = await client.post("/api/v1/private-tenders", headers=_headers(), json=_body(sector_code="NOT_A_SECTOR"))
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_replay_with_the_same_key_returns_the_same_tender(client: AsyncClient) -> None:
    key = f"pr-replay-{uuid4()}"
    first = await client.post("/api/v1/private-tenders", headers=_headers(key=key), json=_body())
    replay = await client.post("/api/v1/private-tenders", headers=_headers(key=key), json=_body())
    assert first.status_code == 200 and replay.status_code == 200
    assert replay.json() == first.json()
