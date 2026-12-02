# CYRKIL Tenders — Operations & Verification Runbook

> **Related:** [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`DECISIONS.md`](./DECISIONS.md) · [`ROADMAP.md`](./ROADMAP.md) · [`AGENTS.md`](../AGENTS.md)

---

## 1. Local Setup (Docker + `uv`)

1. **Copy environment template** (never commit real secrets):
   ```powershell
   Copy-Item .env.example .env
   ```
2. **Start Phase A stack** from `cyrkil-tender-platform-`:
   ```powershell
   docker compose up -d --build
   docker compose ps
   ```
3. **Verify service health:**
   - `GET http://localhost:8000/healthz` -> `200 OK` (liveness)
   - `GET http://localhost:8000/readyz` -> `200 OK` (`asyncpg` pool + `cyrkil_app` RLS check)
   - `GET http://localhost:3000` -> Next.js 16 CYRKIL UI (browser talks **only** to `/api/bff/*`)
4. **Local Python tooling with `uv`** (for running tests/migrations outside containers):
   ```powershell
   cd services/core-api
   uv sync
   uv run pytest
   ```

---

## 2. Database Migrations (Alembic) & Rollback

Migrations run against `DATABASE_ADMIN_URL` (never `cyrkil_app`).

- **Apply all migrations:**
  ```powershell
  cd services/core-api
  uv run alembic upgrade head
  ```
- **Check current revision & history:**
  ```powershell
  uv run alembic current
  uv run alembic history --verbose
  ```
- **Rollback one revision:**
  ```powershell
  uv run alembic downgrade -1
  ```
- **Rollback to base (destructive — dev only):**
  ```powershell
  uv run alembic downgrade base
  ```

---

## 3. Idempotent Trial Seeding

The trial seed (`TED-2026-418920`, `SIMULATED TRIAL SEED`, plus `Acme Rival SARL` isolation tenant) is idempotent:

```powershell
cd services/core-api
uv run python -m app.seed.trial_seed
```

Running the command twice must leave counts unchanged (`tender_count = 1` per tenant, `suppliers = 2`, `local_partners = 3`) with zero duplicate rows.

---

## 4. RLS & Evidence Vault Verification Checklist

Run these checks after migrations and seeding:

1. **Non-Superuser Role Check:** Confirm `DATABASE_APP_URL` connects as `cyrkil_app` (not `postgres`) and `rolsuper = false`, `rolbypassrls = false`.
2. **Cross-Tenant RLS Isolation:**
   - Open a `psql` session as `cyrkil_app` without `app.current_tenant_id` set -> `SELECT count(*) FROM tenders;` returns `0`.
   - Set `SET LOCAL app.current_tenant_id = '<acme_rival_uuid>';` -> `CYRKIL Demo Bidder SAS` rows are invisible (`0` rows returned for `TED-2026-418920`).
3. **Evidence Vault Immutability:**
   - Attempt `UPDATE audit_log SET action = 'TAMPERED' WHERE ...;` or `DELETE FROM audit_log;` -> PostgreSQL trigger must raise `AUDIT_LOG_IMMUTABLE`.
   - Call `GET /api/v1/tenders/{id}/audit-log/verify` (via BFF) -> returns `{"valid": true, "event_count": N}`.
4. **Hard `409` Export Gate:**
   - Ingest Addendum v2 (`TED-2026-418920-COR1`) -> confirm `bid_sections` transition to `NEEDS_REAPPROVAL` and `POST /api/v1/tenders/{id}/bids/export` returns `HTTP 409 Conflict` (`STALE_VERSION_APPROVAL_BLOCKED`).

---

## 5. Dual-Agent Handover Notes (Antigravity + Claude Code)

- **Single Source of Truth:** All shared rules live in [`AGENTS.md`](../AGENTS.md) (<150 lines). `CLAUDE.md` imports `@AGENTS.md` on line 1.
- **MCP Config Parity:** Keep `../.agents/mcp_config.json`, `../.mcp.json`, and `.mcp.json` byte-for-byte identical whenever updating `mcp-tender-server`.
- **Kit Verification:** Before any handover or PR, run from `D:\Work\Cyrkil`:
  ```powershell
  python .agents/scripts/validate_kit.py
  python .agents/scripts/checklist.py .
  ```
