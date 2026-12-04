from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import delete, insert, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.db.models import AuditLog, Organisation, OutboxEvent, SanctionsEntry, SanctionsListRun, SanctionsScreening, Supplier, Tenant, User
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal, engine
from app.db.urls import asyncpg_url
from app.main import app
from app.modules.audit.service import compute_audit_hash
from app.modules.sanctions import refresh
from app.modules.sanctions.repository import SanctionsRepository
from app.modules.sanctions.rules import Entry


@pytest.mark.asyncio
async def test_linked_screening_and_signatory_review_are_idempotent_and_audited() -> None:
    await engine.dispose()
    tenant, lead, signatory, supplier, organisation = (uuid4() for _ in range(5))
    async with AsyncSessionLocal.begin() as session:
        await set_tenant_context(session, tenant)
        session.add(Tenant(id=tenant, name="Sanctions test"))
        await session.flush()
        session.add_all([
            User(id=lead, tenant_id=tenant, full_name="Lead", email=f"{lead}@example.test",
                 role="COMMERCIAL_LEAD"),
            User(id=signatory, tenant_id=tenant, full_name="Signatory", email=f"{signatory}@example.test",
                 role="AUTHORIZED_SIGNATORY"),
            Supplier(id=supplier, tenant_id=tenant, legal_name="Société Générale SA", origin_country="FR",
                     supplier_role="FACTORY", sanctions_screening_status="NEEDS_REVIEW"),
        ])
        await session.flush()
        session.add(Organisation(id=organisation, tenant_id=tenant, kind="SUPPLIER", created_by=lead, supplier_id=supplier))

    path = f"/api/v1/sanctions/supplier/{supplier}"
    dossier_path = f"/api/v1/sanctions/organisation/{organisation}"
    headers = {"X-Tenant-ID": str(tenant), "X-Actor-ID": str(lead), "Idempotency-Key": str(uuid4())}
    signer_headers = {**headers, "X-Actor-ID": str(signatory), "Idempotency-Key": str(uuid4())}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        missing_key = await client.post(path, headers={"X-Tenant-ID": str(tenant), "X-Actor-ID": str(lead)})
        assert missing_key.status_code == 422
        res = await client.post(dossier_path, headers=headers)
        assert res.status_code == 200, res.text
        screening = res.json()
        assert screening["decision"] is None
        assert (await client.post(path, headers=headers)).json() == screening
        assert (await client.get(path, headers=headers)).json() == screening
        assert (await client.get(path, headers={**headers, "X-Tenant-ID": str(uuid4())})).status_code == 404

        body = {"screening_id": screening["id"], "decision": "CONFIRMED_MATCH", "note": "Verified listing evidence."}
        rejected = await client.post(f"{path}/review", headers={**headers, "X-Actor-Role": "ADMIN"}, json=body)
        assert rejected.status_code == 403
        assert (await client.post(f"{path}/review", headers=signer_headers, json={**body, "note": "  "})).status_code == 422
        response = await client.post(f"{path}/review", headers=signer_headers, json=body)
        assert response.status_code == 200, response.text
        accepted = response.json()
        assert accepted["decision"] == "CONFIRMED_MATCH" and accepted["note"] == body["note"]
        assert (await client.post(f"{path}/review", headers=signer_headers, json=body)).json() == accepted
        assert (await client.get(dossier_path, headers=headers)).json() == accepted
        stale = await client.post(f"{path}/review", headers={**signer_headers, "Idempotency-Key": str(uuid4())}, json=body)
        assert stale.status_code == 409

    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, tenant)
        audit = list(await session.scalars(select(AuditLog).order_by(AuditLog.created_at)))
        assert [row.action for row in audit] == ["SANCTIONS_SCREENED", "SANCTIONS_REVIEWED"]
        assert audit[1].prev_hash == audit[0].record_hash
        assert audit[1].actor_id == signatory and audit[1].payload_json["note"] == body["note"]
        assert audit[1].record_hash == compute_audit_hash(
            audit[1].prev_hash, tenant, signatory, "SANCTIONS_REVIEWED", "supplier", supplier,
            audit[1].payload_json, audit[1].created_at.astimezone(UTC).isoformat(),
        )
        assert set(await session.scalars(select(OutboxEvent.event_type))) == {"SANCTIONS_SCREENED", "SANCTIONS_REVIEWED"}
        assert len(list(await session.scalars(select(SanctionsScreening)))) == 2
        assert (await session.get(Supplier, supplier)).sanctions_screening_status == "BLOCKED"
    await engine.dispose()


@pytest.mark.asyncio
async def test_refresh_keeps_previous_rows_on_download_and_store_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    await engine.dispose()
    owner = create_async_engine(asyncpg_url(settings.database_admin_url), poolclass=NullPool)
    repo = SanctionsRepository()
    url = refresh.UN_XML
    old = Entry("test-s2", "Previous Entry", (), "entity", None, "test")
    previous_time = datetime.now(UTC) - timedelta(days=1)
    keys = [str(uuid4()) for _ in range(3)]

    def invalid_entry(_: bytes) -> list[Entry]:
        # PostgreSQL rejects this kind after the transaction has deleted the previous snapshot.
        return [Entry("failed", "Would overwrite", (), "unsupported", None, "test")]

    try:
        async with owner.connect() as connection:
            for table in ("sanctions_entries", "sanctions_list_runs"):
                await connection.execute(text(f"CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING ALL)"))
            await connection.commit()
            sessions = async_sessionmaker(connection, expire_on_commit=False)
            async with sessions.begin() as session:
                await repo.save_run(session, "UN", keys[0], previous_time, [old], "a" * 64, None)
            async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(503))) as client:
                await refresh._refresh_feed("UN", client, sessions, keys[1])

            monkeypatch.setitem(refresh.FEEDS, "UN", ((url,), invalid_entry))
            async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200, content=b"test"))) as client:
                await refresh._refresh_feed("UN", client, sessions, keys[2])
            async with sessions() as session:
                rows = list(await session.scalars(select(SanctionsEntry).where(SanctionsEntry.list_name == "UN")))
                assert [(row.entry_id, row.name) for row in rows] == [(old.entry_id, old.name)]
                runs = dict((await session.execute(
                    select(SanctionsListRun.idempotency_key, SanctionsListRun.error).where(
                        SanctionsListRun.idempotency_key.in_(keys)
                    )
                )).all())
                assert runs == {keys[0]: None, keys[1]: "DOWNLOAD_FAILED", keys[2]: "STORE_FAILED"}

        async with AsyncSessionLocal() as session:
            with pytest.raises(DBAPIError, match="row-level security"):
                await session.execute(insert(SanctionsScreening).values(
                    id=uuid4(), tenant_id=uuid4(), subject_type="supplier", subject_id=uuid4(),
                    actor_id=uuid4(), result={}, created_at=datetime.now(UTC),
                ))
    finally:
        await owner.dispose()
        await engine.dispose()


@pytest.mark.asyncio
async def test_app_role_refreshes_global_lists_but_not_tenant_tables(monkeypatch: pytest.MonkeyPatch) -> None:
    # The admin URL is unreachable: the refresh must succeed through the app role alone.
    monkeypatch.setattr(refresh.settings, "database_admin_url", "postgresql+psycopg://nobody:x@127.0.0.1:1/none")
    entry = Entry("app-role-refresh", "App Role Refresh", (), "entity", None, "test")
    key = str(uuid4())

    async def fake_download(_: httpx.AsyncClient, __: str) -> bytes:
        return b"test"

    for source in list(refresh.FEEDS):
        monkeypatch.setitem(refresh.FEEDS, source, (refresh.FEEDS[source][0], lambda *_: [entry]))
    monkeypatch.setattr(refresh, "_download", fake_download)
    try:
        await refresh.refresh_lists(key)
        async with AsyncSessionLocal() as session:
            runs = (await session.scalars(select(SanctionsListRun).where(SanctionsListRun.idempotency_key == key))).all()
            assert sorted(run.list_name for run in runs) == ["EU", "OFAC_SDN", "UN"]
            assert all(run.status == "SUCCEEDED" for run in runs)
            # Without tenant context the tenant table rejects the write; the global refresh grant does not widen it.
            with pytest.raises(DBAPIError, match="row-level security"):
                await session.execute(text(
                    "INSERT INTO sanctions_screenings (id, tenant_id, subject_type, subject_id, actor_id, result, created_at) "
                    "VALUES (gen_random_uuid(), gen_random_uuid(), 'supplier', gen_random_uuid(), gen_random_uuid(), '{}', now())"
                ))
    finally:
        async with AsyncSessionLocal() as session:
            await session.execute(delete(SanctionsListRun).where(SanctionsListRun.idempotency_key == key))
            await session.execute(delete(SanctionsEntry).where(SanctionsEntry.entry_id == entry.entry_id))
            await session.commit()
        await engine.dispose()
