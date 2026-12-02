"""Phase B integration: optimistic-lock race, cross-tenant RLS, and read-only analytics role.

Runs against live cyrkil-postgres + core-api (docker compose --profile app up -d).
"""

import asyncio
import shutil
import subprocess
from uuid import uuid4

import httpx
import psycopg
import pytest

from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import (
    SECTION_FIN_ID,
    TENANT_CYRKIL_ID,
    TENANT_RIVAL_ID,
    TENDER_SEED_ID,
    TENDER_V1_ID,
    USER_CLAIRE_ID,
    USER_JEANLUC_ID,
    USER_KARIM_ID,
)
from conftest import ADDENDUM_V2_PAYLOAD, CORE_API_URL, PG_ADMIN_DSN, PG_APP_DSN, PG_READONLY_DSN, core_headers

TENDER = f"/api/v1/tenders/{TENDER_SEED_ID}"


# --- (a) Real concurrent optimistic-lock race -----------------------------------------------

async def _race_stale_approval_vs_addendum(approval_delay_s: float) -> tuple[httpx.Response, httpx.Response]:
    async with httpx.AsyncClient(base_url=CORE_API_URL, timeout=30.0) as client:

        async def stale_approval() -> httpx.Response:
            await asyncio.sleep(approval_delay_s)
            return await client.post(
                f"{TENDER}/bid-sections/{SECTION_FIN_ID}/transition",
                headers=core_headers(USER_KARIM_ID, f"race-approve-{uuid4()}"),
                json={"target_status": "APPROVED", "expected_version": 1, "rationale": "Stale v1 approval racing COR1."},
            )

        addendum = client.post(
            f"{TENDER}/addenda/ingest",
            headers=core_headers(USER_CLAIRE_ID, f"race-cor1-{uuid4()}"),
            json=ADDENDUM_V2_PAYLOAD,
        )
        return await asyncio.gather(stale_approval(), addendum)


def _assert_post_race_invariants(approval: httpx.Response, addendum: httpx.Response, delay: float) -> None:
    assert addendum.status_code == 200, addendum.text
    assert addendum.json()["tender_status"] == "NEEDS_REAPPROVAL"
    # A stale write that loses the lock must be a clean 409, never a 5xx or a silent success.
    assert approval.status_code in (200, 409), approval.text
    if approval.status_code == 409:
        assert approval.json()["detail"]["code"] == "OPTIMISTIC_LOCK_CONFLICT"

    with psycopg.connect(PG_ADMIN_DSN) as conn:
        status = conn.execute("SELECT status FROM bid_sections WHERE id = %s", (SECTION_FIN_ID,)).fetchone()[0]
        current_version = conn.execute(
            "SELECT tv.version_number FROM tenders t JOIN tender_versions tv ON tv.id = t.current_version_id WHERE t.id = %s",
            (TENDER_SEED_ID,),
        ).fetchone()[0]
        stale_approved = conn.execute(
            "SELECT count(*) FROM bid_sections WHERE tender_id = %s AND status = 'APPROVED' AND approved_tender_version_id = %s",
            (TENDER_SEED_ID, TENDER_V1_ID),
        ).fetchone()[0]
    assert (current_version, status, stale_approved) == (2, "NEEDS_REAPPROVAL", 0), delay

    export = httpx.post(
        f"{CORE_API_URL}{TENDER}/bids/export",
        headers=core_headers(USER_JEANLUC_ID, f"race-export-{uuid4()}"),
        json={"draft_preview": False},
        timeout=30.0,
    )
    assert export.status_code == 409, export.text
    assert export.json()["detail"]["code"] == "STALE_VERSION_APPROVAL_BLOCKED"

    vault = httpx.get(f"{CORE_API_URL}{TENDER}/audit-log/verify", headers=core_headers(USER_CLAIRE_ID), timeout=30.0)
    assert vault.status_code == 200 and vault.json()["valid"] is True, (delay, vault.text)


def test_stale_v1_approval_never_survives_concurrent_addendum_v2() -> None:
    # Stagger the approval across the addendum's ~10-30 ms transaction so both orderings occur.
    outcomes: dict[float, int] = {}
    for delay in (0.0, 0.0, 0.005, 0.01, 0.015, 0.02, 0.03, 0.1, 0.25):
        reset_trial_to_v1()
        approval, addendum = asyncio.run(_race_stale_approval_vs_addendum(delay))
        _assert_post_race_invariants(approval, addendum, delay)
        outcomes[delay] = approval.status_code
    # Proves the race really ran both ways: approval-first (cascade re-flips it) and addendum-first (409).
    assert set(outcomes.values()) == {200, 409}, outcomes


# --- (b) Cross-tenant RLS isolation across every tenant table -------------------------------

def _tenant_tables(conn: psycopg.Connection) -> list[str]:
    rows = conn.execute(
        """
        SELECT c.table_name FROM information_schema.columns c
        JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'
        ORDER BY 1
        """
    ).fetchall()
    return [r[0] for r in rows]


def test_every_tenant_table_forces_rls_and_isolates_tenants() -> None:
    with psycopg.connect(PG_ADMIN_DSN) as admin:
        tables = _tenant_tables(admin)
        assert {"buyers", "idempotency_keys", "tenders", "bid_sections", "audit_log"} <= set(tables)
        flags = dict(
            (name, (rls, force))
            for name, rls, force in admin.execute(
                "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class "
                "WHERE relnamespace = 'public'::regnamespace AND relname = ANY(%s)",
                (tables,),
            ).fetchall()
        )
        cyrkil_rows = {
            t: admin.execute(f'SELECT count(*) FROM "{t}" WHERE tenant_id = %s', (TENANT_CYRKIL_ID,)).fetchone()[0]
            for t in tables
        }
        # Give idempotency_keys real CYRKIL rows so its isolation is actually exercised.
        admin.execute(
            "INSERT INTO idempotency_keys (id, tenant_id, idempotency_key, endpoint, request_hash, response_status, "
            "response_body_json, expires_at) VALUES (%s, %s, %s, 'TEST:/rls', 'x', 200, '{}'::jsonb, now() + interval '1 hour')",
            (uuid4(), TENANT_CYRKIL_ID, f"rls-probe-{uuid4()}"),
        )
        admin.commit()
        cyrkil_rows["idempotency_keys"] += 1

    assert all(flags[t] == (True, True) for t in tables), {t: f for t, f in flags.items() if f != (True, True)}
    assert cyrkil_rows["buyers"] > 0 and cyrkil_rows["tenders"] > 0

    with psycopg.connect(PG_APP_DSN) as app_conn:
        role = app_conn.execute(
            "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"
        ).fetchone()
        assert role == (False, False)

        # No tenant context -> nothing visible anywhere.
        for t in tables:
            assert app_conn.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0] == 0, t
        app_conn.rollback()

        # Rival tenant context -> zero CYRKIL rows in every tenant table.
        with app_conn.transaction():
            app_conn.execute("SELECT set_config('app.current_tenant_id', %s, true)", (str(TENANT_RIVAL_ID),))
            leaked = {
                t: n
                for t in tables
                if (n := app_conn.execute(f'SELECT count(*) FROM "{t}" WHERE tenant_id = %s', (TENANT_CYRKIL_ID,)).fetchone()[0])
            }
            assert leaked == {}

        # CYRKIL context sees exactly its own rows (policy is not simply deny-all).
        with app_conn.transaction():
            app_conn.execute("SELECT set_config('app.current_tenant_id', %s, true)", (str(TENANT_CYRKIL_ID),))
            for t in ("buyers", "tenders", "idempotency_keys"):
                assert app_conn.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0] == cyrkil_rows[t], t

        # Cross-tenant writes are rejected by the policy WITH CHECK.
        with pytest.raises(psycopg.errors.InsufficientPrivilege), app_conn.transaction():
            app_conn.execute("SELECT set_config('app.current_tenant_id', %s, true)", (str(TENANT_RIVAL_ID),))
            app_conn.execute(
                "INSERT INTO buyers (id, tenant_id, canonical_buyer_id, legal_name, country_code) "
                "VALUES (%s, %s, 'rls-probe', 'RLS Probe', 'FR')",
                (uuid4(), TENANT_CYRKIL_ID),
            )


# --- (c) Analytics is strictly read-only -----------------------------------------------------

def test_cyrkil_readonly_role_cannot_write() -> None:
    with psycopg.connect(PG_READONLY_DSN) as ro:
        assert ro.execute("SELECT count(*) FROM market_award_records").fetchone()[0] > 0
        ro.rollback()
        for stmt in (
            "DELETE FROM market_award_records",
            "UPDATE market_award_records SET notice_ref = notice_ref",
            "CREATE TABLE ro_probe (id int)",
        ):
            with pytest.raises(psycopg.errors.InsufficientPrivilege), ro.transaction():
                ro.execute(stmt)


DUCKDB_WRITE_PROBE = """
import duckdb
from app.engine import get_cursor
cur = get_cursor()
assert cur.execute("SELECT count(*) FROM pg.public.market_award_records").fetchone()[0] > 0
try:
    cur.execute("DELETE FROM pg.public.market_award_records")
except duckdb.Error as exc:
    print("READ_ONLY_ENFORCED", type(exc).__name__)
else:
    raise SystemExit("WRITE_SUCCEEDED")
"""


def test_duckdb_attach_rejects_writes_inside_container() -> None:
    # DuckDB's native binary only runs inside the Linux container (Windows Smart App Control blocks it).
    docker = shutil.which("docker")
    if docker is None:
        pytest.skip("docker CLI not available")
    running = subprocess.run(
        [docker, "inspect", "-f", "{{.State.Running}}", "cyrkil-analytics-duckdb"], capture_output=True, text=True
    )
    if running.stdout.strip() != "true":
        pytest.skip("cyrkil-analytics-duckdb container not running")
    probe = subprocess.run(
        [docker, "exec", "cyrkil-analytics-duckdb", "python", "-c", DUCKDB_WRITE_PROBE],
        capture_output=True, text=True, timeout=120,
    )
    assert probe.returncode == 0, probe.stdout + probe.stderr
    assert "READ_ONLY_ENFORCED" in probe.stdout
