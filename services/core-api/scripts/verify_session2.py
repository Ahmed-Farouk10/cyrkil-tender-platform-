"""Session 2 verification script: tests RLS isolation, audit_log immutability, SHA-256 chain, and sanctions default."""

import asyncio
from datetime import date
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import create_engine, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import Session

from app.config import settings
from app.core.idempotency import IdempotencyService
from app.db.models import AuditLog, LocalPartner, Supplier, Tender
from app.db.rls import set_tenant_context, set_tenant_context_sync
from app.seed.trial_seed import (
    TENANT_CYRKIL_ID,
    TENANT_RIVAL_ID,
    compute_audit_hash,
)


def verify_all() -> None:
    app_engine = create_engine(settings.database_app_sync_url)

    # 1. Verify unset app.current_tenant_id returns 0 rows
    with Session(app_engine) as s:
        rows = s.execute(select(Tender)).scalars().all()
        assert len(rows) == 0, f"Expected 0 tenders without tenant context, got {len(rows)}"
    print("[PASS] RLS: Unset app.current_tenant_id returns 0 rows")

    # 2. Verify Tenant 1 sees ONLY TED-2026-418920 (SIMULATED TRIAL SEED)
    with Session(app_engine) as s:
        set_tenant_context_sync(s, TENANT_CYRKIL_ID)
        t1_tenders = s.execute(select(Tender)).scalars().all()
        assert len(t1_tenders) == 1, f"Expected 1 tender for Tenant 1, got {len(t1_tenders)}"
        assert t1_tenders[0].external_ref == "TED-2026-418920"
        assert t1_tenders[0].is_simulated_seed is True
        assert t1_tenders[0].seed_badge == "SIMULATED TRIAL SEED"

        sup_count = len(s.execute(select(Supplier)).scalars().all())
        partner_count = len(s.execute(select(LocalPartner)).scalars().all())
        assert sup_count == 2, f"Expected 2 suppliers, got {sup_count}"
        assert partner_count == 3, f"Expected 3 local partners, got {partner_count}"
    print("[PASS] RLS: Tenant 1 sees only TED-2026-418920 (SIMULATED TRIAL SEED), 2 suppliers, 3 partners")

    # 3. Verify Tenant 2 sees ONLY BOAMP-2026-999001
    with Session(app_engine) as s:
        set_tenant_context_sync(s, TENANT_RIVAL_ID)
        t2_tenders = s.execute(select(Tender)).scalars().all()
        assert len(t2_tenders) == 1, f"Expected 1 tender for Tenant 2, got {len(t2_tenders)}"
        assert t2_tenders[0].external_ref == "BOAMP-2026-999001"
    print("[PASS] RLS: Tenant 2 sees only its own rival tender (zero cross-tenant leakage)")

    # 4. Verify audit_log immutability (UPDATE & DELETE blocked) & SHA-256 chain
    with Session(app_engine) as s:
        set_tenant_context_sync(s, TENANT_CYRKIL_ID)
        entries = s.execute(select(AuditLog).order_by(AuditLog.created_at)).scalars().all()
        assert len(entries) >= 1, "Expected at least 1 audit_log entry"

        prev = "GENESIS"
        for entry in entries:
            expected_hash = compute_audit_hash(
                prev,
                entry.tenant_id,
                entry.actor_id,
                entry.action,
                entry.entity_type,
                entry.entity_id,
                entry.payload_json,
                entry.created_at.isoformat(),
            )
            assert entry.record_hash == expected_hash, f"Hash mismatch on audit_log {entry.id}"
            prev = entry.record_hash
    print(f"[PASS] Evidence Vault: SHA-256 hash chain verified ({len(entries)} entry/entries)")

    # Test UPDATE & DELETE rejection even as admin (trigger) and as cyrkil_app (privilege + trigger)
    admin_engine = create_engine(settings.database_admin_url)
    for label, eng in [("cyrkil_app", app_engine), ("admin_trigger", admin_engine)]:
        with Session(eng) as s:
            if label == "cyrkil_app":
                set_tenant_context_sync(s, TENANT_CYRKIL_ID)
            for op_sql in [
                "UPDATE audit_log SET action = 'TAMPERED'",
                "DELETE FROM audit_log",
                "TRUNCATE audit_log",
            ]:
                failed = False
                try:
                    s.execute(text(op_sql))
                    s.commit()
                except DBAPIError:
                    s.rollback()
                    failed = True
                assert failed, f"Expected {op_sql} to fail under {label}"
    print("[PASS] Evidence Vault: UPDATE, DELETE, and TRUNCATE on audit_log blocked by privilege + trigger")

    # 5. Verify sanctions_screening_status defaults to NEEDS_REVIEW when omitted
    with Session(app_engine) as s:
        set_tenant_context_sync(s, TENANT_CYRKIL_ID)
        temp_id = uuid4()
        s.execute(
            text(
                """
                INSERT INTO suppliers (id, tenant_id, legal_name, supplier_role, origin_country)
                VALUES (:id, :tid, 'Default Check Co', 'TRADER', 'FR')
                """
            ),
            {"id": str(temp_id), "tid": str(TENANT_CYRKIL_ID)},
        )
        status = s.execute(
            text("SELECT sanctions_screening_status FROM suppliers WHERE id = :id"),
            {"id": str(temp_id)},
        ).scalar_one()
        assert status == "NEEDS_REVIEW", f"Expected NEEDS_REVIEW default, got {status}"
        s.rollback()
    print("[PASS] Schema: sanctions_screening_status defaults to NEEDS_REVIEW")

    # 6. Verify RLS on buyers & idempotency_keys
    with Session(app_engine) as s:
        assert len(s.execute(text("SELECT id FROM buyers")).all()) == 0
        assert len(s.execute(text("SELECT id FROM idempotency_keys")).all()) == 0

    with Session(app_engine) as s:
        set_tenant_context_sync(s, TENANT_CYRKIL_ID)
        t1_buyers = s.execute(text("SELECT canonical_buyer_id FROM buyers")).scalars().all()
        assert t1_buyers == ["FR-SIRET-20004697700019"], f"Unexpected buyers for T1: {t1_buyers}"

    with Session(app_engine) as s:
        set_tenant_context_sync(s, TENANT_RIVAL_ID)
        t2_buyers = s.execute(text("SELECT canonical_buyer_id FROM buyers")).scalars().all()
        assert t2_buyers == ["FR-SIRET-21130055300016"], f"Unexpected buyers for T2: {t2_buyers}"
    print("[PASS] RLS: buyers & idempotency_keys isolated per tenant")

    # 7. Verify PostgreSQL tsvector + GIN full-text search on tender_clauses
    with Session(app_engine) as s:
        set_tenant_context_sync(s, TENANT_CYRKIL_ID)
        refs = s.execute(
            text(
                "SELECT clause_ref FROM tender_clauses "
                "WHERE search_tsv @@ plainto_tsquery('simple', 'separately testable')"
            )
        ).scalars().all()
        assert "1.1" in refs, f"Expected clause 1.1 in FTS results, got {refs}"
    print("[PASS] Search: PostgreSQL tsvector + GIN full-text search matched clause 1.1")

    # 8. Verify FastAPI /healthz and /readyz probes + X-Request-ID header
    from fastapi.testclient import TestClient
    from app.main import app

    with TestClient(app) as client:
        hz = client.get("/healthz")
        assert hz.status_code == 200 and hz.json()["status"] == "ok"
        assert "x-request-id" in hz.headers
        rz = client.get("/readyz")
        assert rz.status_code == 200 and rz.json()["status"] == "ready"
    print("[PASS] Probes: /healthz and /readyz return 200 with X-Request-ID")

    # 9. Verify async pool reuse RLS isolation & IdempotencyService live
    asyncio.run(verify_async_stage0())


async def verify_async_stage0() -> None:
    async_engine = create_async_engine(settings.database_app_url, pool_size=1, max_overflow=0)
    async_session = async_sessionmaker(async_engine, expire_on_commit=False)
    try:
        # 9a. Single-connection pool reuse must not leak tenant context
        async with async_session() as s1:
            await set_tenant_context(s1, TENANT_CYRKIL_ID)
            t1_rows = (await s1.execute(select(Tender))).scalars().all()
            assert len(t1_rows) == 1, f"Expected 1 tender for Tenant 1 in async pool, got {len(t1_rows)}"
            await s1.commit()

        async with async_session() as s2:
            leaked_rows = (await s2.execute(select(Tender))).scalars().all()
            assert len(leaked_rows) == 0, f"Tenant context leaked across pool checkout! Got {len(leaked_rows)} rows"
        print("[PASS] Async Pool RLS: Single-connection pool reuse returns 0 rows without tenant context")

        # 9b. IdempotencyService save + replay + hash-mismatch 409 + race replay
        idem = IdempotencyService()
        test_key = f"stage0-verify-{uuid4()}"
        endpoint = "POST /v1/test/idempotency"
        hash_a = idem.compute_request_hash({"amount": 100, "currency": "EUR"})
        hash_b = idem.compute_request_hash({"amount": 200, "currency": "EUR"})

        async with async_session() as s:
            await set_tenant_context(s, TENANT_CYRKIL_ID)
            saved = await idem.save_response(s, TENANT_CYRKIL_ID, test_key, endpoint, hash_a, 201, {"id": "ok"})
            assert saved == {"status_code": 201, "body": {"id": "ok"}}

            replayed = await idem.get_cached_response(s, TENANT_CYRKIL_ID, test_key, endpoint, hash_a)
            assert replayed == {"status_code": 201, "body": {"id": "ok"}}

            got_409 = False
            try:
                await idem.get_cached_response(s, TENANT_CYRKIL_ID, test_key, endpoint, hash_b)
            except HTTPException as exc:
                assert exc.status_code == 409
                got_409 = True
            assert got_409, "Expected HTTPException(409) on idempotency hash mismatch"

            race_replay = await idem.save_response(s, TENANT_CYRKIL_ID, test_key, endpoint, hash_a, 201, {"id": "new"})
            assert race_replay == {"status_code": 201, "body": {"id": "ok"}}
            await s.rollback()
        print("[PASS] IdempotencyService: save + replay + hash-mismatch 409 + race replay verified live")
    finally:
        await async_engine.dispose()


if __name__ == "__main__":
    verify_all()
