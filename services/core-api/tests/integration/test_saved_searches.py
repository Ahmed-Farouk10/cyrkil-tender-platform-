"""Saved searches: CRUD with idempotent replay, the scheduled matcher's open-notice rule, and the outbox, against live cyrkil-postgres."""

from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient
import pytest
from sqlalchemy import select

from app.db.models import AuditLog, OutboxEvent
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.trial_seed import TENANT_CYRKIL_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import AUTH, baseline, client  # noqa: F401

BASE = "/api/v1/saved-searches"
INTERNAL = "/api/v1/internal/saved-searches"
OPEN_DEADLINE = "2099-01-15T23:59:59+00:00"
CLOSED_DEADLINE = "2001-01-15T23:59:59+00:00"


def _headers(key: str | None = None) -> dict[str, str]:
    return {
        "X-Tenant-ID": str(TENANT_CYRKIL_ID),
        "X-Actor-ID": str(USER_CLAIRE_ID),
        "Idempotency-Key": key or f"saved-{uuid4()}",
    }


def _create_body(name: str = "Pumps in France") -> dict[str, Any]:
    return {"name": name, "query": {"q": "pumps", "countries": ["FR"], "sector": None}}


async def _outbox_types(saved_search_id: str) -> list[str]:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        rows = await session.execute(select(OutboxEvent.event_type, OutboxEvent.payload_json))
        return [event_type for event_type, payload in rows.all() if payload.get("saved_search_id") == saved_search_id]


async def _audit_actions(saved_search_id: str) -> list[str]:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        rows = await session.execute(select(AuditLog.action, AuditLog.entity_id).order_by(AuditLog.created_at))
        return [action for action, entity_id in rows.all() if str(entity_id) == saved_search_id]


@pytest.mark.asyncio
async def test_create_is_idempotent_and_listed(client: AsyncClient) -> None:
    key = f"saved-{uuid4()}"
    first = await client.post(BASE, headers=_headers(key), json=_create_body())
    assert first.status_code == 200, first.text
    replay = await client.post(BASE, headers=_headers(key), json=_create_body())
    assert replay.json() == first.json()

    listed = await client.get(BASE, headers=_headers())
    assert listed.status_code == 200, listed.text
    ids = [item["id"] for item in listed.json()["items"]]
    assert ids.count(first.json()["id"]) == 1
    assert "SAVED_SEARCH_CREATED" in await _audit_actions(first.json()["id"])


@pytest.mark.asyncio
async def test_matcher_records_only_open_notices_once_and_raises_one_event(client: AsyncClient) -> None:
    created = (await client.post(BASE, headers=_headers(), json=_create_body("Open only"))).json()
    saved_id = created["id"]
    notices = [
        {"portal": "TED", "external_ref": "OPEN-1", "title": "Pump A", "deadline": OPEN_DEADLINE},
        {"portal": "TED", "external_ref": "CLOSED-1", "title": "Pump B", "deadline": CLOSED_DEADLINE},
        {"portal": "TED", "external_ref": "UNKNOWN-1", "title": "Pump C", "deadline": None},
    ]
    body = {"tenant_id": str(TENANT_CYRKIL_ID), "notices": notices}

    first = await client.post(f"{INTERNAL}/{saved_id}/matches", headers=AUTH, json=body)
    assert first.status_code == 200, first.text
    assert first.json() == {"saved_search_id": saved_id, "open_matches": 1, "new_matches": 1}

    second = await client.post(f"{INTERNAL}/{saved_id}/matches", headers=AUTH, json=body)
    assert second.json()["new_matches"] == 0

    listed = (await client.get(BASE, headers=_headers())).json()["items"]
    row = next(item for item in listed if item["id"] == saved_id)
    assert row["last_match_count"] == 1
    assert row["last_run_at"] is not None
    assert (await _outbox_types(saved_id)).count("SAVED_SEARCH_MATCH") == 1


@pytest.mark.asyncio
async def test_due_list_and_delete_are_protected_and_audited(client: AsyncClient) -> None:
    saved_id = (await client.post(BASE, headers=_headers(), json=_create_body("To delete"))).json()["id"]

    due = await client.get(f"{INTERNAL}/due?limit=20", headers=AUTH)
    assert due.status_code == 200, due.text
    assert saved_id in [item["id"] for item in due.json()["items"]]
    assert (await client.get(f"{INTERNAL}/due")).status_code == 401

    deleted = await client.delete(f"{BASE}/{saved_id}", headers=_headers())
    assert deleted.status_code == 200, deleted.text
    assert deleted.json() == {"id": saved_id, "deleted": True}
    assert saved_id not in [item["id"] for item in (await client.get(BASE, headers=_headers())).json()["items"]]
    assert "SAVED_SEARCH_DELETED" in await _audit_actions(saved_id)

    missing = await client.delete(f"{BASE}/{UUID(saved_id)}", headers=_headers())
    assert missing.status_code == 404
