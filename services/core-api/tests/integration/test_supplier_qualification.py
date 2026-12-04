"""Supplier qualification files, expiry alerts in the outbox, and consortium coverage of the seed tender, against live cyrkil-postgres."""

from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient
import pytest
from sqlalchemy import select

from app.db.models import OutboxEvent
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.trial_seed import (
    SUPPLIER_AQUACORE_ID,
    SUPPLIER_HYDROFORGE_ID,
    TENANT_CYRKIL_ID,
    TENDER_SEED_ID,
    USER_CLAIRE_ID,
)
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401

_TENANT_HEADERS = {"X-Tenant-ID": str(TENANT_CYRKIL_ID)}


def _actor_headers(key: str | None = None) -> dict[str, str]:
    return {**_TENANT_HEADERS, "X-Actor-ID": str(USER_CLAIRE_ID), "Idempotency-Key": key or f"qual-{uuid4()}"}


def _url(supplier_id: UUID, suffix: str = "qualification") -> str:
    return f"/api/v1/suppliers/{supplier_id}/{suffix}"


def _document_body(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "doc_type": "ISO 9001",
        "issuer": "Certification Body",
        "issued_on": "2025-01-01",
        "expires_on": "2099-01-01",
        "factory_scope": "Plant A",
        "product_scope": "HS 8413.70",
        "verified": True,
    }
    body.update(overrides)
    return body


async def _expiry_event_count(document_id: str) -> int:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        rows = await session.execute(select(OutboxEvent.event_type, OutboxEvent.payload_json))
        return sum(
            1
            for event_type, payload in rows.all()
            if event_type == "SUPPLIER_DOCUMENT_EXPIRY" and payload.get("document_id") == document_id
        )


@pytest.mark.asyncio
async def test_new_supplier_file_starts_with_every_fact_to_confirm(client: AsyncClient) -> None:
    response = await client.get(_url(SUPPLIER_HYDROFORGE_ID), headers=_TENANT_HEADERS)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["documents_status"] == "TO_CONFIRM"
    assert body["capacity_status"] == "TO_CONFIRM"
    assert body["quantity_status"] == "TO_CONFIRM"
    assert body["lead_time_status"] == "TO_CONFIRM"


@pytest.mark.asyncio
async def test_update_facts_then_document_makes_the_file_verified_and_queues_expiry_alerts(client: AsyncClient) -> None:
    facts = {
        "supplier_type": "FACTORY",
        "capacity_status": "VERIFIED",
        "quantity_status": "TO_CONFIRM",
        "lead_time_status": "TO_CONFIRM",
    }
    # Writes to AQUACORE: HYDROFORGE must stay untouched for the TO_CONFIRM test, whatever ran before it.
    updated = await client.put(_url(SUPPLIER_AQUACORE_ID), headers=_actor_headers(), json=facts)
    assert updated.status_code == 200, updated.text
    assert updated.json()["supplier_type"] == "FACTORY"

    key = f"doc-{uuid4()}"
    added = await client.post(_url(SUPPLIER_AQUACORE_ID, "documents"), headers=_actor_headers(key), json=_document_body())
    assert added.status_code == 200, added.text
    document = added.json()
    assert document["verified"] is True
    assert document["expired"] is False
    assert await _expiry_event_count(document["id"]) == 3

    replay = await client.post(_url(SUPPLIER_AQUACORE_ID, "documents"), headers=_actor_headers(key), json=_document_body())
    assert replay.json() == document

    file = (await client.get(_url(SUPPLIER_AQUACORE_ID), headers=_TENANT_HEADERS)).json()
    assert file["documents_status"] == "VERIFIED"
    assert file["capacity_status"] == "VERIFIED"


@pytest.mark.asyncio
async def test_document_must_not_expire_before_it_is_issued(client: AsyncClient) -> None:
    response = await client.post(
        _url(SUPPLIER_AQUACORE_ID, "documents"),
        headers=_actor_headers(),
        json=_document_body(issued_on="2026-06-01", expires_on="2026-01-01"),
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_consortium_coverage_lists_partners_and_what_is_missing(client: AsyncClient) -> None:
    response = await client.get(
        f"/api/v1/tenders/{TENDER_SEED_ID}/consortium-coverage",
        headers=_TENANT_HEADERS,
        params=[("supplier_id", str(SUPPLIER_HYDROFORGE_ID)), ("supplier_id", str(SUPPLIER_AQUACORE_ID))],
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert len(body["partners"]) == 2
    assert body["missing_count"] == sum(1 for row in body["requirements"] if row["missing"])
    assert all(row["covered_by"] == [] for row in body["requirements"] if row["missing"])


@pytest.mark.asyncio
async def test_consortium_coverage_rejects_an_unknown_supplier(client: AsyncClient) -> None:
    response = await client.get(
        f"/api/v1/tenders/{TENDER_SEED_ID}/consortium-coverage",
        headers=_TENANT_HEADERS,
        params={"supplier_id": str(uuid4())},
    )
    assert response.status_code == 404
