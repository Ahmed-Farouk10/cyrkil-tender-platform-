# CYRKIL Tenders — Operations & Verification Runbook

> **Related:** [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`DECISIONS.md`](./DECISIONS.md) · [`ROADMAP.md`](./ROADMAP.md) · [`AGENTS.md`](../AGENTS.md)

---

## 1. Local Setup (Docker + `uv`)

1. **Copy environment template** (never commit real secrets):
   ```powershell
   Copy-Item .env.example .env
   ```
2. **Start the full stack** from `cyrkil-tender-platform-` (see [§6](#6-one-command-startup-observability--demo-replay) for first-run migrations + seed):
   ```powershell
   docker compose --profile app up -d --build
   docker compose ps
   ```
   Without `--profile app` only `postgres` starts.
3. **Verify service health:**
   - `GET http://localhost:8000/healthz` -> `200 OK` (liveness)
   - `GET http://localhost:8000/readyz` -> `200 OK` (`asyncpg` pool + `cyrkil_app` RLS check)
   - `GET http://localhost:3000` -> Next.js 16 CYRKIL UI (browser talks **only** to `/api/bff/*`)
4. **Local Python tooling with `uv`** (for running tests/migrations outside containers):
   ```powershell
   cd services/core-api
   uv sync --extra dev
   uv run python -m pytest
   ```
   Use `python -m pytest`: Windows Smart App Control blocks the `pytest.exe` shim.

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

---

## 6. One-Command Startup, Observability & Demo Replay

All commands run from `cyrkil-tender-platform-`.

1. **One-command startup** (Postgres + core-api + ai-worker + mcp-tender-server + analytics-duckdb + web):
   ```powershell
   docker compose --profile app up -d --build
   ```
   **First run on an empty volume only**, then open `http://127.0.0.1:3000`:
   ```powershell
   cd services/core-api; uv run alembic upgrade head; uv run python -m app.seed.trial_seed; cd ../..
   ```
2. **Observability (Prometheus `:9090`, Grafana `:3001`)** alongside the app stack:
   ```powershell
   docker compose -f docker-compose.yml -f docker-compose.observability.yml --profile app up -d
   ```
   - `GET http://127.0.0.1:9090/api/v1/targets` -> `core-api` and `ai-worker` both `health: "up"`.
   - `GET http://127.0.0.1:3001/api/search` (basic auth `admin` / `GRAFANA_ADMIN_PASSWORD`) -> `CYRKIL Layer 09 — Operations & Governance Control Tower`.
   - Tear down only the observability containers and their volumes:
     ```powershell
     docker compose -f docker-compose.yml -f docker-compose.observability.yml rm -sfv prometheus grafana
     docker volume rm cyrkil-tender-platform-_prometheus-data cyrkil-tender-platform-_grafana-data
     ```
3. **Reset-to-v1 demo replay** (deletes v2+, approvals, enquiries, outbox, idempotency keys and the tender's audit events, then re-seeds `TED-2026-418920` v1; dev/demo only):
   ```powershell
   cd services/core-api; uv run python -m app.seed.reset_trial; cd ../..
   # or, with no host Python: docker exec cyrkil-core-api python -m app.seed.reset_trial
   ```
   Then replay in the UI: **Governance** approve `FINANCIAL_OFFER` + `ADMINISTRATIVE_FILE` -> **Workspace** *Ingest Addendum v2* -> **Sourcing** `HydroForge` = `NON_COMPLIANT` -> **Governance** *Official Export* = `409` card -> approve all four sections -> export `200` -> *Verify Cryptographic Chain* (`valid=True`) -> **Market Intelligence**.

---

## 7. Phase B Test Pyramid

Requires the stack from §6 running. Every suite resets the trial tender to v1 before and after.

```powershell
# Per-service unit/integration (host); DuckDB tests run inside its Linux container (Smart App Control blocks DuckDB on Windows)
cd services/core-api; uv run --extra dev python -m pytest -q; cd ../..
cd services/ai-worker; uv run --extra dev python -m pytest -q; cd ../..
cd services/mcp-tender-server; uv run --extra dev python -m pytest -q; cd ../..
docker run --rm --network cyrkil-tender-platform-_default -v ${PWD}/services/analytics-duckdb/tests:/app/tests `
  -e ANALYTICS_PG_DSN="host=postgres port=5432 dbname=cyrkil_tenders user=cyrkil_readonly password=cyrkil_ro_dev_password" `
  cyrkil-tender-platform--analytics-duckdb sh -c "pip install -q pytest httpx && python -m pytest -q tests"

# Root suite: optimistic-lock race, RLS, read-only analytics, OpenAPI/409/BFF/ai-worker contracts
uv run --project services/core-api --extra dev python -m pytest -q tests/integration tests/contract

# Playwright E2E walkthrough (first run: npm ci; npx playwright install chromium)
cd tests; npx playwright test; cd ..
```

After an intentional `core-api` API change, refresh the contract snapshot with `$env:UPDATE_OPENAPI_SNAPSHOT=1` before the root suite. CI runs the same pyramid in `.github/workflows/ci-cd.yml`; `deploy-production` stays Phase 2 Future Work (manual dispatch + environment approval, fails closed).

---

## 8. Vercel Frontend + Local Docker Backend (Tunnel Gateway)

`apps/web` runs on Vercel; Postgres, core-api, ai-worker, mcp-tender-server and analytics-duckdb stay in Docker Desktop. Traffic path: browser -> Vercel BFF `/api/bff/*` -> `https://<random>.trycloudflare.com` (`cyrkil-tunnel`) -> `cyrkil-gateway:8080` (nginx) -> `core-api:8000` (`/api/v1/*`) or `analytics-duckdb:8003` (`/analytics/*`). Nothing is installed on Windows; `cloudflared` runs as a container.

1. **Set the shared secret** in `.env` (the gateway refuses to start without it):
   ```powershell
   # any 64-char random hex string, e.g. from Git Bash: openssl rand -hex 32
   Add-Content .env "CYRKIL_BFF_SECRET=<generated-secret>"
   ```
2. **Start backend + gateway + tunnel** (no local `web`; Vercel hosts it):
   ```powershell
   docker compose -f docker-compose.yml -f docker-compose.tunnel.yml --profile app up -d --build postgres core-api ai-worker analytics-duckdb gateway tunnel tunnel-sync
   docker exec cyrkil-core-api alembic upgrade head
   docker exec cyrkil-core-api python -m app.seed.reset_trial
   docker logs cyrkil-tunnel 2>&1 | Select-String trycloudflare.com
   ```
   The gateway config is `infra/gateway/default.conf.template`; nginx substitutes only `${CYRKIL_BFF_SECRET}` (`NGINX_ENVSUBST_FILTER`), so `$http_*` variables are untouched.
3. **Smoke-test the gateway** (replace the URL):
   - `curl -i https://<random>.trycloudflare.com/api/v1/tenders` -> `403` (no secret).
   - `curl -i -H "X-CYRKIL-BFF-SECRET: <secret>" https://<random>.trycloudflare.com/analytics/demand` -> `200`.
4. **Configure Vercel** (Project -> Settings -> Environment Variables; mark secrets *Sensitive*):
   - `CORE_API_URL` / `ANALYTICS_URL` = `https://<random>.trycloudflare.com` (fallback only; see step 5)
   - `CYRKIL_BFF_SECRET` = same value as `.env`
   - `BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD` = demo login for the public URL (`src/proxy.ts`; the app serves `503` on Vercel if unset, so it can never go live unprotected). Rotate the password in Vercel without a code change.
   - `GLOBAL_CONFIG` = connection string of the project's Global Config store (Storage -> Global Config -> connect to project).

   `apps/web/vercel.json` sets `git.deploymentEnabled: false`: pushes to `main` (from any agent) **never** auto-deploy. Deploy deliberately from the dashboard (*Deployments -> Redeploy*) or the Vercel API/CLI.

   The BFF adds `X-CYRKIL-BFF-SECRET` to every upstream call (JSON and SSE) only when `CYRKIL_BFF_SECRET` is set, so local dev without the gateway is unchanged. All `/api/bff/**` handlers are `force-dynamic`, so Vercel never caches governance, diff or audit responses.
5. **Tunnel URL auto-sync (no redeploy on tunnel restart):** the BFF reads `backend_url` from Global Config at request time (30 s cache, keeps the last known URL if Global Config is briefly unreachable, falls back to `CORE_API_URL`/`ANALYTICS_URL`). `cyrkil-tunnel-sync` polls cloudflared's `/quicktunnel` endpoint every 30 s, confirms the new URL reaches the gateway with the secret, then upserts `backend_url`. Enable it by setting `VERCEL_TOKEN`, `VERCEL_TEAM_ID` and `GLOBAL_CONFIG_ID` in `.env`; without them it logs `disabled` and exits 0.
   ```powershell
   docker logs cyrkil-tunnel-sync   # expect: published backend_url=https://<random>.trycloudflare.com
   ```
6. **Run the E2E against the deployment:**
   ```powershell
   $env:BASE_URL="https://<app>.vercel.app"; $env:BASIC_AUTH_USER="..."; $env:BASIC_AUTH_PASSWORD="..."; cd tests; npx playwright test
   ```
7. **Stop the tunnel** (the backend keeps running locally):
   ```powershell
   docker compose -f docker-compose.yml -f docker-compose.tunnel.yml --profile app rm -sf tunnel-sync tunnel gateway
   ```

**Limits (demo only):** anyone holding `CYRKIL_BFF_SECRET` can send any `X-Tenant-ID`, and anyone with the Basic Auth login can drive the full demo; rotate both after demos. `VERCEL_TOKEN` has account-wide scope and lives only in the gitignored `.env`. Cloudflare documents that quick tunnels do not support Server-Sent Events and cap in-flight requests at 200; for live alert streaming or a permanent hostname, switch `cyrkil-tunnel` to a named Cloudflare tunnel (`tunnel run --token ...`) and drop `tunnel-sync`.
