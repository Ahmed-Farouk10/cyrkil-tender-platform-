"""Outbox webhook dispatch against live cyrkil-postgres, with an in-process HTTP server as the webhook.

Test events are dated in the year 2000 (so they sort first) and the candidate scan is narrowed to the
test tenant, so a run never delivers anyone else's pending events.
"""

import asyncio
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import time
from typing import Any
from uuid import UUID, uuid4

from httpx import ASGITransport, AsyncClient
from prometheus_client import REGISTRY
import pytest
import pytest_asyncio
from sqlalchemy import delete, select, update

from app.config import settings
from app.db.models import OutboxEvent, Tenant
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal, engine
from app.main import app
from app.modules.alerts import repository

TOKEN = "test-dispatch-token"
URL = "/api/v1/internal/outbox/dispatch"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


class _Webhook:
    def __init__(self) -> None:
        self.status = 200
        self.delay = 0.0
        self.strict = False
        self.bodies: list[dict[str, Any]] = []


@pytest.fixture
def webhook(monkeypatch: pytest.MonkeyPatch) -> Iterator[_Webhook]:
    hook = _Webhook()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            hook.bodies.append(body)
            time.sleep(hook.delay)
            self.send_response(400 if hook.strict and "event" in body else hook.status)
            self.end_headers()

        def log_message(self, *_args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(settings, "outbox_webhook_url", f"http://127.0.0.1:{server.server_port}/SECRET-PATH")
    monkeypatch.setattr(settings, "outbox_dispatch_token", TOKEN)
    yield hook
    server.shutdown()
    server.server_close()


@pytest_asyncio.fixture
async def tenant(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[UUID]:
    tenant_id = uuid4()
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, tenant_id)
        session.add(
            Tenant(id=tenant_id, name=f"TEST-Outbox {tenant_id}", default_timezone="Europe/Paris", home_country="FR")
        )
        await session.commit()

    scan = repository.list_due_event_refs

    async def only_this_tenant(session: Any, limit: int) -> list[tuple[UUID, UUID]]:
        return [ref for ref in await scan(session, limit) if ref[1] == tenant_id]

    monkeypatch.setattr(repository, "list_due_event_refs", only_this_tenant)
    try:
        yield tenant_id
    finally:
        async with AsyncSessionLocal() as session:
            await set_tenant_context(session, tenant_id)
            await session.execute(delete(OutboxEvent).where(OutboxEvent.tenant_id == tenant_id))
            await session.execute(delete(Tenant).where(Tenant.id == tenant_id))
            await session.commit()
        await engine.dispose()


async def _add_events(tenant_id: UUID, count: int = 1, **fields: Any) -> list[UUID]:
    ids = [uuid4() for _ in range(count)]
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, tenant_id)
        session.add_all(
            OutboxEvent(
                id=event_id,
                tenant_id=tenant_id,
                event_type="TEST-ALERT",
                payload_json={"external_ref": "TEST-<!channel>"},
                created_at=datetime(2000, 1, 1, tzinfo=UTC) + timedelta(seconds=i),
                **fields,
            )
            for i, event_id in enumerate(ids)
        )
        await session.commit()
    return ids


async def _events(tenant_id: UUID) -> list[OutboxEvent]:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, tenant_id)
        stmt = select(OutboxEvent).where(OutboxEvent.tenant_id == tenant_id).order_by(OutboxEvent.created_at)
        return list((await session.execute(stmt)).scalars())


async def _make_due(tenant_id: UUID, event_id: UUID) -> None:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, tenant_id)
        await session.execute(
            update(OutboxEvent)
            .where(OutboxEvent.id == event_id)
            .values(next_attempt_at=datetime.now(UTC) - timedelta(seconds=1))
        )
        await session.commit()


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


@pytest.mark.asyncio
async def test_success_marks_delivered_and_skips_future_reminders(webhook: _Webhook, tenant: UUID) -> None:
    (due,) = await _add_events(tenant)
    await _add_events(tenant, scheduled_for_utc=datetime.now(UTC) + timedelta(days=1))
    before = REGISTRY.get_sample_value("cyrkil_outbox_delivered_total") or 0.0
    async with _client() as client:
        response = await client.post(URL, headers=AUTH)
    assert response.json() == {"delivery": "enabled", "delivered": 1, "failed": 0}
    events = {event.id: event for event in await _events(tenant)}
    sent = events.pop(due)
    assert sent.status == "DELIVERED" and sent.delivered_at is not None
    assert [event.status for event in events.values()] == ["PENDING"]
    assert len(webhook.bodies) == 1
    assert webhook.bodies[0]["event"]["id"] == str(due)
    assert "TEST-&lt;!channel&gt;" in webhook.bodies[0]["text"]
    assert REGISTRY.get_sample_value("cyrkil_outbox_delivered_total") == before + 1


@pytest.mark.asyncio
async def test_strict_target_gets_text_only(webhook: _Webhook, tenant: UUID) -> None:
    webhook.strict = True
    await _add_events(tenant)
    async with _client() as client:
        assert (await client.post(URL, headers=AUTH)).json()["delivered"] == 1
    assert set(webhook.bodies[-1]) == {"text"}


@pytest.mark.asyncio
async def test_webhook_500_backs_off_then_fails_after_five_attempts(webhook: _Webhook, tenant: UUID) -> None:
    webhook.status = 500
    (event_id,) = await _add_events(tenant)
    before = REGISTRY.get_sample_value("cyrkil_outbox_delivery_failures_total") or 0.0
    async with _client() as client:
        for attempt in range(1, 6):
            started = datetime.now(UTC)
            assert (await client.post(URL, headers=AUTH)).json()["failed"] == 1
            (event,) = await _events(tenant)
            assert (event.attempts, event.last_error) == (attempt, "HTTP 500")
            if attempt < 5:
                assert event.status == "PENDING"
                base = timedelta(minutes=5 * 2 ** (attempt - 1))
                slack = timedelta(seconds=10)  # clock difference between app and database
                assert base - slack <= event.next_attempt_at - started <= base * 1.25 + slack
                # Not due yet: a run during the backoff window sends nothing.
                assert (await client.post(URL, headers=AUTH)).json()["failed"] == 0
                await _make_due(tenant, event_id)
        assert event.status == "FAILED"
        assert (await client.post(URL, headers=AUTH)).json()["failed"] == 0
    assert len(webhook.bodies) == 5
    assert REGISTRY.get_sample_value("cyrkil_outbox_delivery_failures_total") == before + 5


@pytest.mark.asyncio
async def test_delivery_error_never_contains_url(
    webhook: _Webhook, tenant: UUID, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "outbox_webhook_url", "bogus://SECRET-PATH")
    await _add_events(tenant)
    async with _client() as client:
        assert (await client.post(URL, headers=AUTH)).json()["failed"] == 1
    (event,) = await _events(tenant)
    assert event.last_error and "SECRET-PATH" not in event.last_error


@pytest.mark.asyncio
async def test_concurrent_dispatch_never_sends_twice(webhook: _Webhook, tenant: UUID) -> None:
    webhook.delay = 0.1
    ids = await _add_events(tenant, 8)
    async with _client() as client:
        runs = await asyncio.gather(*(client.post(URL, headers=AUTH) for _ in range(4)))
    assert sum(run.json()["delivered"] for run in runs) == 8
    assert sorted(body["event"]["id"] for body in webhook.bodies) == sorted(map(str, ids))


@pytest.mark.asyncio
async def test_token_is_required(webhook: _Webhook, tenant: UUID, monkeypatch: pytest.MonkeyPatch) -> None:
    await _add_events(tenant)
    async with _client() as client:
        assert (await client.post(URL)).status_code == 401
        assert (await client.post(URL, headers={"Authorization": "Bearer wrong"})).status_code == 401
        monkeypatch.setattr(settings, "outbox_dispatch_token", "")
        assert (await client.post(URL, headers=AUTH)).status_code == 503
    assert webhook.bodies == []


@pytest.mark.asyncio
async def test_no_webhook_url_reports_disabled_and_changes_nothing(
    webhook: _Webhook, tenant: UUID, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "outbox_webhook_url", "")
    await _add_events(tenant)
    async with _client() as client:
        # Routed matches still go out without a default webhook, so the counts are reported; none were sent here.
        assert (await client.post(URL, headers=AUTH)).json() == {"delivery": "disabled", "delivered": 0, "failed": 0}
        alerts = await client.get(f"/api/v1/tenders/{uuid4()}/alerts", headers={"X-Tenant-ID": str(tenant)})
    assert alerts.json()["delivery"] == "disabled"
    (event,) = await _events(tenant)
    assert (event.status, event.attempts, event.delivered_at) == ("PENDING", 0, None)


@pytest.mark.asyncio
async def test_app_role_still_cannot_read_other_tenants(tenant: UUID) -> None:
    await _add_events(tenant)
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, uuid4())
        assert (await session.execute(select(OutboxEvent))).scalars().all() == []
