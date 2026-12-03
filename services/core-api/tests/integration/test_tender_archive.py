"""Archive / restore a tender (remove from the list, keep all history), against live cyrkil-postgres."""

from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient, Response
import pytest
from sqlalchemy import select

from app.db.models import AuditLog, OutboxEvent, Tender
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID, USER_JEANLUC_ID
from tests.integration.test_tender_monitoring import AUTH, DUE, _import, baseline, client  # noqa: F401


def _headers(actor: UUID = USER_CLAIRE_ID, key: str | None = None) -> dict[str, str]:
    return {"X-Tenant-ID": str(TENANT_CYRKIL_ID), "X-Actor-ID": str(actor), "Idempotency-Key": key or f"arc-{uuid4()}"}


async def _call(
    client: AsyncClient, tender_id: Any, verb: str, body: dict[str, Any] | None = None, **headers: Any
) -> Response:
    return await client.post(f"/api/v1/tenders/{tender_id}/{verb}", headers=_headers(**headers), json=body)


async def _listed(client: AsyncClient, archived: bool = False) -> set[str]:
    url = f"/api/v1/tenders?limit=100{'&archived=true' if archived else ''}"
    return {item["id"] for item in (await client.get(url, headers=_headers())).json()["items"]}


async def _records(tender_id: Any) -> tuple[Tender, list[AuditLog], list[str]]:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        tender = (await session.execute(select(Tender).where(Tender.id == UUID(str(tender_id))))).scalar_one()
        audit = await session.execute(
            select(AuditLog).where(AuditLog.tender_id == tender.id).order_by(AuditLog.created_at)
        )
        events = await session.execute(select(OutboxEvent.event_type).where(OutboxEvent.tender_id == tender.id))
        return tender, list(audit.scalars()), list(events.scalars())


@pytest.mark.asyncio
async def test_archive_hides_restore_brings_back_and_history_stays(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    before, _, _ = await _records(tender_id)

    archived = await _call(client, tender_id, "archive", {"reason": "  not our sector  "})
    assert archived.status_code == 200, archived.text
    assert archived.json()["archived_at"] is not None
    assert tender_id not in await _listed(client) and tender_id in await _listed(client, archived=True)
    detail = await client.get(f"/api/v1/tenders/{tender_id}", headers=_headers())
    assert detail.status_code == 200 and detail.json()["archived_at"] is not None

    again = await _call(client, tender_id, "archive")
    assert again.status_code == 200 and again.json() == archived.json()

    restored = await _call(client, tender_id, "restore")
    assert restored.status_code == 200 and restored.json()["archived_at"] is None
    assert (await _call(client, tender_id, "restore")).status_code == 200
    assert tender_id in await _listed(client) and tender_id not in await _listed(client, archived=True)

    tender, audit, events = await _records(tender_id)
    assert (tender.archived_at, tender.archived_by) == (None, None)
    assert (tender.updated_at, tender.version, tender.status) == (before.updated_at, before.version, before.status)
    assert [a.action for a in audit] == ["TENDER_IMPORTED_LIVE", "TENDER_ARCHIVED", "TENDER_RESTORED"]
    assert audit[1].payload_json == {"reason": "not our sector"}
    assert events.count("TENDER_ARCHIVED") == 1 and events.count("TENDER_RESTORED") == 1
    verified = await client.get(f"/api/v1/tenders/{tender_id}/audit-log/verify", headers=_headers())
    assert verified.status_code == 200 and verified.json()["valid"] is True, verified.text


@pytest.mark.asyncio
async def test_replayed_key_changes_nothing(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    key = f"arc-{uuid4()}"
    first = await _call(client, tender_id, "archive", {"reason": "x"}, key=key)
    await _call(client, tender_id, "restore")
    replay = await _call(client, tender_id, "archive", {"reason": "x"}, key=key)
    assert replay.status_code == 200 and replay.json() == first.json()
    assert tender_id in await _listed(client)
    _, audit, _ = await _records(tender_id)
    assert [a.action for a in audit].count("TENDER_ARCHIVED") == 1
    assert (await _call(client, tender_id, "archive", {"reason": "other"}, key=key)).status_code == 409


@pytest.mark.asyncio
async def test_unknown_actor_unknown_tender_and_bad_input_are_refused(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    for verb in ("archive", "restore"):
        assert (await _call(client, tender_id, verb, actor=uuid4())).status_code == 403
        assert (await _call(client, uuid4(), verb)).status_code == 404
    assert (await _call(client, tender_id, "archive", {"reason": "x" * 301})).status_code == 422
    no_key = {k: v for k, v in _headers().items() if k != "Idempotency-Key"}
    assert (await client.post(f"/api/v1/tenders/{tender_id}/archive", headers=no_key)).status_code == 422
    other_tenant = {**_headers(), "X-Tenant-ID": str(uuid4())}
    assert (await client.post(f"/api/v1/tenders/{tender_id}/archive", headers=other_tenant)).status_code == 403
    assert tender_id in await _listed(client)


@pytest.mark.asyncio
async def test_refresh_skips_archived_tenders(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]

    async def due() -> set[str]:
        return {i["id"] for i in (await client.get(f"{DUE}?limit=50", headers=AUTH)).json()["items"]}

    assert tender_id in await due()
    await _call(client, tender_id, "archive")
    assert tender_id not in await due()
    await _call(client, tender_id, "restore")
    assert tender_id in await due()


@pytest.mark.asyncio
async def test_archived_seed_cannot_be_exported_and_reset_restores_it(client: AsyncClient) -> None:
    assert (await _call(client, TENDER_SEED_ID, "archive")).status_code == 200
    export = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/bids/export",
        headers=_headers(USER_JEANLUC_ID),
        json={"draft_preview": False},
    )
    assert export.status_code == 409 and export.json()["detail"] == {"code": "TENDER_ARCHIVED"}, export.text
    reset_trial_to_v1()
    assert str(TENDER_SEED_ID) in await _listed(client)
    tender, _, _ = await _records(TENDER_SEED_ID)
    assert (tender.archived_at, tender.archived_by) == (None, None)
