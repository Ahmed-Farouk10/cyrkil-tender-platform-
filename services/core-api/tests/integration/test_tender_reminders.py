"""Deadline reminder lead days (GET/PUT) and the reminders queued for a new addendum, against live cyrkil-postgres."""

from datetime import UTC, datetime, timedelta
import hashlib
from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient
import pytest
from sqlalchemy import select

from app.db.models import AuditLog, OutboxEvent
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.trial_seed import TENANT_CYRKIL_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import _import, baseline, client  # noqa: F401


def _headers(key: str | None = None, actor: UUID = USER_CLAIRE_ID, tenant: UUID = TENANT_CYRKIL_ID) -> dict[str, str]:
    return {"X-Tenant-ID": str(tenant), "X-Actor-ID": str(actor), "Idempotency-Key": key or f"rem-{uuid4()}"}


def _url(tender_id: Any) -> str:
    return f"/api/v1/tenders/{tender_id}/reminders"


async def _rows(tender_id: Any) -> list[dict[str, Any]]:
    """Reminder outbox rows of the tender, as plain values (safe after the session closes)."""
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        stmt = select(OutboxEvent).where(
            OutboxEvent.tender_id == UUID(str(tender_id)), OutboxEvent.event_type.like("DEADLINE_REMINDER%")
        )
        return [
            {
                "event_type": e.event_type,
                "status": e.status,
                "payload_json": e.payload_json,
                "scheduled_for_utc": e.scheduled_for_utc,
            }
            for e in (await session.execute(stmt)).scalars()
        ]


async def _audit_actions(tender_id: Any) -> list[str]:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        stmt = select(AuditLog.action).where(AuditLog.tender_id == UUID(str(tender_id))).order_by(AuditLog.created_at)
        return list((await session.execute(stmt)).scalars())


def _lead_days(rows: list[dict[str, Any]], status: str) -> list[int]:
    return sorted(r["payload_json"]["lead_days"] for r in rows if r["status"] == status)


@pytest.mark.asyncio
async def test_put_replaces_pending_reminders_and_is_audited(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    assert _lead_days(await _rows(tender_id), "PENDING") == [1, 7]

    put = await client.put(_url(tender_id), headers=_headers(), json={"lead_days": [1, 3]})
    assert put.status_code == 200, put.text
    body = put.json()
    assert body["lead_days"] == [3, 1]
    assert [s["kind"] for s in body["scheduled"]] == ["CLOSING", "CLOSING"]

    rows = await _rows(tender_id)
    assert _lead_days(rows, "PENDING") == [1, 3]
    assert _lead_days(rows, "CANCELLED") == [1, 7]

    got = await client.get(_url(tender_id), headers=_headers())
    assert got.status_code == 200, got.text
    assert got.json() == body

    actions = await _audit_actions(tender_id)
    assert actions.count("REMINDERS_UPDATED") == 1
    verified = await client.get(f"/api/v1/tenders/{tender_id}/audit-log/verify", headers=_headers())
    assert verified.status_code == 200 and verified.json()["valid"] is True, verified.text


@pytest.mark.asyncio
async def test_replayed_key_with_same_body_returns_the_same_answer(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    key = f"rem-{uuid4()}"
    first = await client.put(_url(tender_id), headers=_headers(key), json={"lead_days": [5]})
    replay = await client.put(_url(tender_id), headers=_headers(key), json={"lead_days": [5]})
    assert replay.status_code == 200 and replay.json() == first.json()
    assert (await client.put(_url(tender_id), headers=_headers(key), json={"lead_days": [2]})).status_code == 409
    assert (await _audit_actions(tender_id)).count("REMINDERS_UPDATED") == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("lead_days", [[0], [91], [1, 2, 3, 4, 5, 6], [3, 3], []])
async def test_invalid_lead_days_are_refused(client: AsyncClient, lead_days: list[int]) -> None:
    tender_id = (await _import(client))["tender_id"]
    response = await client.put(_url(tender_id), headers=_headers(), json={"lead_days": lead_days})
    assert response.status_code == 422, response.text
    assert _lead_days(await _rows(tender_id), "PENDING") == [1, 7]


@pytest.mark.asyncio
async def test_other_tenant_and_unknown_actor_are_refused(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    other_tenant = _headers(tenant=uuid4())
    assert (await client.put(_url(tender_id), headers=other_tenant, json={"lead_days": [2]})).status_code == 403
    assert (await client.get(_url(tender_id), headers=other_tenant)).status_code == 403
    assert (await client.put(_url(tender_id), headers=_headers(actor=uuid4()), json={"lead_days": [2]})).status_code == 403
    no_key = {k: v for k, v in _headers().items() if k != "Idempotency-Key"}
    assert (await client.put(_url(tender_id), headers=no_key, json={"lead_days": [2]})).status_code == 422
    assert _lead_days(await _rows(tender_id), "PENDING") == [1, 7]


@pytest.mark.asyncio
async def test_addendum_queues_closing_and_enquiry_reminders_for_the_new_version(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    closing = datetime.now(UTC) + timedelta(days=40)
    enquiry = datetime.now(UTC) + timedelta(days=30)
    addendum = {
        "addendum_ref": f"ADD-{uuid4().hex[:8]}",
        "closing_at_utc": closing.isoformat(),
        "buyer_timezone": "Europe/Paris",
        "closing_time_published": True,
        "timezone_published": True,
        "enquiry_deadline_utc": enquiry.isoformat(),
        "official_source_url": "https://ted.europa.eu/en/notice/-/detail/reminder-cor1",
        "document_filename": "reminder_cor1.html",
        "document_sha256": hashlib.sha256(uuid4().bytes).hexdigest(),
    }
    response = await client.post(f"/api/v1/tenders/{tender_id}/addenda/ingest", headers=_headers(), json=addendum)
    assert response.status_code == 200, response.text
    assert response.json()["cancelled_reminders"] == 2

    pending = [r for r in await _rows(tender_id) if r["status"] == "PENDING"]
    closing_times = sorted(r["scheduled_for_utc"] for r in pending if r["event_type"] == "DEADLINE_REMINDER_V2")
    enquiry_times = sorted(
        r["scheduled_for_utc"] for r in pending if r["event_type"] == "DEADLINE_REMINDER_ENQUIRY_V2"
    )
    assert closing_times == [closing - timedelta(days=7), closing - timedelta(days=1)]
    assert enquiry_times == [enquiry - timedelta(days=7), enquiry - timedelta(days=1)]
