"""Read the network under both tenant contexts using the real app role and RLS."""

from httpx import AsyncClient
import pytest
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENANT_RIVAL_ID
from tests.integration.test_tender_monitoring import _import, baseline, client  # noqa: F401


@pytest.mark.asyncio
async def test_network_keeps_private_tenders_and_node_details_in_tenant_scope(
    client: AsyncClient,
):  # noqa: F811
    imported = await _import(
        client, buyer_name="TEST-Network buyer", buyer_country="FR"
    )
    owner_headers = {"X-Tenant-ID": str(TENANT_CYRKIL_ID)}
    rival_headers = {"X-Tenant-ID": str(TENANT_RIVAL_ID)}
    query = "/api/v1/network?buyer=TEST-Network"
    response = await client.get(query, headers=owner_headers)
    assert response.status_code == 200, response.text
    graph = response.json()
    tender_id = f"tender:{imported['tender_id']}"
    assert tender_id in {n["id"] for n in graph["nodes"]}
    assert len(graph["nodes"]) <= 300
    buyer = next(n for n in graph["nodes"] if n["kind"] == "BUYER")
    detail = await client.get(
        f"/api/v1/network/nodes/{buyer['id']}?buyer=TEST-Network", headers=owner_headers
    )
    assert detail.status_code == 200
    assert any(
        r["tender_id"] == imported["tender_id"] for r in detail.json()["records"]
    )
    rival = await client.get(query, headers=rival_headers)
    assert rival.status_code == 200 and rival.json()["nodes"] == []
    counts = await client.get("/api/v1/network/countries", headers=owner_headers)
    rival_counts = await client.get("/api/v1/network/countries", headers=rival_headers)
    assert counts.status_code == 200 and rival_counts.status_code == 200
    assert any(
        c["country"] == "FR" and c["open_tenders"] >= 1
        for c in counts.json()["countries"]
    )
    assert rival_counts.json()["countries"] == []
    assert (
        await client.get(
            f"/api/v1/network/nodes/{buyer['id']}?buyer=TEST-Network",
            headers=rival_headers,
        )
    ).status_code == 404
    assert (
        await client.get("/api/v1/network?cpv=invalid", headers=owner_headers)
    ).status_code == 422
