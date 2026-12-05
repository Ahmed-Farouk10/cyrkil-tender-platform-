"""Optional external anchor (AUD-02/03): a daily chain-tip hash is written to the outbox for an external witness."""

from uuid import uuid4

from httpx import ASGITransport, AsyncClient
import pytest
from sqlalchemy import select

from app.config import settings
from app.db.models import OutboxEvent
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal, engine
from app.main import app
from app.modules.audit import service as audit_service
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID

TOKEN = "test-anchor-token"


@pytest.fixture(autouse=True)
def baseline(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "outbox_dispatch_token", TOKEN)
    reset_trial_to_v1()
    yield
    reset_trial_to_v1()


@pytest.mark.asyncio
async def test_anchor_requires_the_dispatch_token() -> None:
    # Fails on the unchanged code: the route does not exist, so every call is 404 rather than 401.
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        response = await http.post("/internal/audit/anchor", headers={"X-Tenant-ID": str(TENANT_CYRKIL_ID)})
    await engine.dispose()
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_anchor_writes_the_verified_tip_to_the_outbox() -> None:
    # Fails on the unchanged code: no anchor route exists, so no AUDIT_CHAIN_ANCHOR event is written.
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        response = await http.post(
            "/internal/audit/anchor",
            headers={"X-Tenant-ID": str(TENANT_CYRKIL_ID), "Authorization": f"Bearer {TOKEN}"},
        )
    await engine.dispose()
    assert response.status_code == 200, response.text
    anchors = {a["tender_id"]: a for a in response.json()["anchors"]}
    anchor = anchors[str(TENDER_SEED_ID)]
    assert anchor["valid"] is True

    async with AsyncSessionLocal() as session:
        chain = await audit_service.AuditService().verify_chain(session, TENANT_CYRKIL_ID, TENDER_SEED_ID)
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        events = (
            await session.execute(select(OutboxEvent).where(OutboxEvent.event_type == "AUDIT_CHAIN_ANCHOR"))
        ).scalars().all()
    await engine.dispose()
    assert anchor["tip_hash"] == chain.latest_hash
    assert any(e.payload_json.get("tip_hash") == chain.latest_hash for e in events)
