"""Integration test for SSE cursor filtering on /api/v1/alerts/stream."""

from datetime import UTC, datetime, timedelta
import json
from typing import Any
from uuid import uuid4

from httpx import ASGITransport, AsyncClient
import pytest
from sqlalchemy import delete

from app.db.models import OutboxEvent, Tenant
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal, engine
from app.main import app


def _parse_sse_events(body: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    for block in body.strip().split("\n\n"):
        if not block.strip():
            continue
        event_id = ""
        payload: dict[str, Any] | None = None
        for line in block.splitlines():
            if line.startswith("id: "):
                event_id = line[4:].strip()
            elif line.startswith("data: "):
                payload = json.loads(line[6:].strip())
        if event_id and payload is not None:
            events.append((event_id, payload))
    return events


@pytest.mark.asyncio
async def test_alerts_stream_cursor_resumes_after_last_event_id() -> None:
    tenant_id = uuid4()
    ev1_id = uuid4()
    ev2_id = uuid4()
    t1 = datetime(2026, 12, 2, 10, 0, 0, tzinfo=UTC)
    t2 = t1 + timedelta(seconds=5)

    async with AsyncSessionLocal() as session:
        # tenants RLS only admits the row whose id matches the session's tenant context.
        await set_tenant_context(session, tenant_id)
        session.add(
            Tenant(
                id=tenant_id,
                name=f"Stream Cursor Test {tenant_id}",
                default_timezone="Europe/Paris",
                home_country="FR",
            )
        )
        await session.flush()
        session.add_all(
            [
                OutboxEvent(
                    id=ev1_id,
                    tenant_id=tenant_id,
                    tender_id=None,
                    event_type="TEST_ALERT_ONE",
                    payload_json={"seq": 1},
                    status="PENDING",
                    created_at=t1,
                ),
                OutboxEvent(
                    id=ev2_id,
                    tenant_id=tenant_id,
                    tender_id=None,
                    event_type="TEST_ALERT_TWO",
                    payload_json={"seq": 2},
                    status="PENDING",
                    created_at=t2,
                ),
            ]
        )
        await session.commit()

    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            res_all = await client.get(
                "/api/v1/alerts/stream?once=true",
                headers={"X-Tenant-ID": str(tenant_id)},
            )
            assert res_all.status_code == 200
            all_events = _parse_sse_events(res_all.text)
            assert len(all_events) == 2
            assert [ev_data["id"] for _, ev_data in all_events] == [str(ev1_id), str(ev2_id)]

            first_sse_id, _ = all_events[0]
            second_sse_id, _ = all_events[1]

            res_after = await client.get(
                "/api/v1/alerts/stream?once=true",
                headers={
                    "X-Tenant-ID": str(tenant_id),
                    "Last-Event-ID": first_sse_id,
                },
            )
            assert res_after.status_code == 200
            resumed_events = _parse_sse_events(res_after.text)
            assert len(resumed_events) == 1
            assert resumed_events[0][0] == second_sse_id
            assert resumed_events[0][1]["id"] == str(ev2_id)
    finally:
        async with AsyncSessionLocal() as session:
            await set_tenant_context(session, tenant_id)
            await session.execute(delete(OutboxEvent).where(OutboxEvent.tenant_id == tenant_id))
            await session.execute(delete(Tenant).where(Tenant.id == tenant_id))
            await session.commit()
        await engine.dispose()
