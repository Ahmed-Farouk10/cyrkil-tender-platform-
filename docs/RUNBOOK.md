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

Migrations (`0001_initial_schema.py` through `0013_items_breakdown.py` in `services/core-api/alembic/versions/`) run against `DATABASE_ADMIN_URL` (never `cyrkil_app`).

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
4. **Role-Gated Approvals & Hard `409` Export Gate:**
   - Approvals read `users.role` from PostgreSQL (never HTTP headers): `TECHNICAL_OFFER`/`SUPPLIER_SELECTION` require `TECHNICAL_BID_LEAD` (or `AUTHORIZED_SIGNATORY`), `FINANCIAL_OFFER` requires `COMMERCIAL_LEAD` (or `AUTHORIZED_SIGNATORY`), and `ADMINISTRATIVE_FILE` + final export require `AUTHORIZED_SIGNATORY`. Approving with `clear_missing_items=true` writes `acknowledged_missing_items` to `audit_log`.
   - Ingest Addendum v2 (`TED-2026-418920-COR1`) -> confirm `bid_sections` transition to `NEEDS_REAPPROVAL` and `POST /api/v1/tenders/{id}/bids/export` returns `HTTP 409 Conflict` (`STALE_VERSION_APPROVAL_BLOCKED`).

---

## 5. Engineering Guardrails & Pre-PR Verification

- **Architecture Spec:** All non-negotiable engineering boundaries live in [`AGENTS.md`](../AGENTS.md) (<150 lines).
- **Pre-PR Verification:** Before opening a pull request, run the lint, service unit tests, and web build from the repository root:
  ```bash
  uvx ruff check --isolated --select E9,F63,F7,F82 services tests
  (cd services/core-api && uv run --extra dev python -m pytest -q)
  for f in tests/*.check.ts; do npx --yes tsx "$f"; done
  (cd apps/web && npx tsc --noEmit && npm run build)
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

# Playwright E2E walkthrough (first run: npm ci; npx playwright install chromium).
# Sign-in must be on: set these (throwaway values) before `docker compose --profile app up`, in the same shell.
$env:BASIC_AUTH_USER="local-basic"; $env:BASIC_AUTH_PASSWORD="<throwaway>"
$env:DEMO_USER_PASSWORDS='{"ahmed":"<pw>","karim":"<pw>","admin":"<pw>"}'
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
   - `DEMO_USER_PASSWORDS`, `SESSION_SECRET`, `BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD` = sign-in for the public URL, see the table in §9 (`src/proxy.ts`; the app serves `503` on Vercel if none is set). Rotate passwords in Vercel without a code change.
   - `GLOBAL_CONFIG` = connection string of the project's Global Config store (Storage -> Global Config -> connect to project).

   Pushes never auto-deploy (`git.deploymentEnabled: false`). Note: the linked Vercel project now uses the root `vercel.json` (all-Vercel services, §9); this tunnel mode remains the local-first control-tower setup.

   The BFF adds `X-CYRKIL-BFF-SECRET` to every upstream call (JSON and SSE) only when `CYRKIL_BFF_SECRET` is set, so local dev without the gateway is unchanged. All `/api/bff/**` handlers are `force-dynamic`, so Vercel never caches governance, diff or audit responses.
5. **Tunnel URL auto-sync (no redeploy on tunnel restart):** the BFF reads `backend_url` from Global Config at request time (30 s cache, keeps the last known URL if Global Config is briefly unreachable, falls back to `CORE_API_URL`/`ANALYTICS_URL`). `cyrkil-tunnel-sync` polls cloudflared's `/quicktunnel` endpoint every 30 s, confirms the new URL reaches the gateway with the secret, then upserts `backend_url`. Enable it by setting `VERCEL_TOKEN`, `VERCEL_TEAM_ID` and `GLOBAL_CONFIG_ID` in `.env`; without them it logs `disabled` and exits 0.
   ```powershell
   docker logs cyrkil-tunnel-sync   # expect: published backend_url=https://<random>.trycloudflare.com
   ```
6. **Run the E2E against the deployment:**
   ```powershell
   $env:BASE_URL="https://<app>.vercel.app"; $env:BASIC_AUTH_USER="..."; $env:BASIC_AUTH_PASSWORD="..."; $env:DEMO_USER_PASSWORDS='<same JSON as Vercel>'; cd tests; npx playwright test
   ```
7. **Stop the tunnel** (the backend keeps running locally):
   ```powershell
   docker compose -f docker-compose.yml -f docker-compose.tunnel.yml --profile app rm -sf tunnel-sync tunnel gateway
   ```

**Limits (demo only):** anyone holding `CYRKIL_BFF_SECRET` can send any `X-Tenant-ID`, and anyone with the Basic Auth login can drive the full demo; rotate both after demos. `VERCEL_TOKEN` has account-wide scope and lives only in the gitignored `.env`. Cloudflare documents that quick tunnels do not support Server-Sent Events and cap in-flight requests at 200; for live alert streaming or a permanent hostname, switch `cyrkil-tunnel` to a named Cloudflare tunnel (`tunnel run --token ...`) and drop `tunnel-sync`.

---

## 9. All-Vercel Services + Neon Postgres (EU)

The root [`vercel.json`](../vercel.json) deploys four services as one project: `web` (Next.js, the **only** public service, at `/`, behind Basic Auth) and three **internal** Python services, `core-api`, `analytics-duckdb` and `ai-worker`. They are reachable only through service bindings, so `X-Tenant-ID` can never be sent to `core-api` from the internet. `mcp-tender-server` stays standalone (stdio / HTTP `/mcp`) and is not called by `core-api` or `apps/web`. Pushes never auto-deploy (`git.deploymentEnabled: false`).

| Binding (caller -> target) | Env var injected by Vercel (never set it yourself) |
| --- | --- |
| `web` -> `core-api` | `CORE_API_URL` |
| `web` -> `analytics-duckdb` | `ANALYTICS_URL` |
| `core-api` -> `ai-worker` | `AI_WORKER_URL` |

### 9.1 Create the Neon database

1. In Neon create a project in **AWS Europe Central 1 (Frankfurt)**, Postgres 16. If you add Neon through the Vercel Marketplace instead, it injects the *owner* credentials (`DATABASE_URL`, `POSTGRES_*`) into every function. The code ignores them, but remove them from the project for least privilege.
2. Copy both owner connection strings (*Connect* -> role `neondb_owner`): the **direct** one (host without `-pooler`) and the **pooled** one (`-pooler` host). Neon's copy-paste form (`?sslmode=require&channel_binding=require`) works everywhere as-is; `core-api` translates it for asyncpg.

| Who connects | Role | Endpoint | Why |
| --- | --- | --- | --- |
| Alembic, `trial_seed`, `reset_trial` (local/CI only) | `neondb_owner` | **direct** | DDL, trigger toggles, owner-only operations |
| `core-api` on Vercel (`DATABASE_APP_URL`) | `cyrkil_app` | **pooled** | many short serverless connections; tenant context is transaction-scoped (`set_config(..., true)`), so transaction pooling is safe |
| `analytics-duckdb` on Vercel (`ANALYTICS_PG_DSN`) | `cyrkil_readonly` | **direct** | DuckDB's postgres scanner relies on session state, which a transaction pooler breaks |

### 9.2 Bootstrap roles, migrate and seed (from your machine; never in the Vercel build)

```powershell
$OWNER_DIRECT = "postgresql://neondb_owner:<pw>@ep-xxx.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
$APP_PW = "<strong-random-password-1>"   # Neon rejects weak passwords for SQL-created roles
$RO_PW  = "<strong-random-password-2>"

# 1. Roles (no superuser needed; uses current_database(), strong passwords)
docker run --rm -v "${PWD}/infra/postgres:/sql:ro" pgvector/pgvector:pg16 psql $OWNER_DIRECT -v ON_ERROR_STOP=1 `
  -c "SET cyrkil.app_password = '$APP_PW'" -c "SET cyrkil.readonly_password = '$RO_PW'" -f /sql/init.sql

# 2. Migrations (0001–0009) + trial seed (direct endpoint)
$env:DATABASE_ADMIN_URL    = $OWNER_DIRECT
$env:DATABASE_APP_SYNC_URL = $OWNER_DIRECT.Replace("neondb_owner:<pw>", "cyrkil_app:$APP_PW")
cd services/core-api; uv run alembic upgrade head; uv run python -m app.seed.trial_seed; cd ../..
```

Demo replay against Neon: the same env vars, then `uv run python -m app.seed.reset_trial`.

### 9.3 Configure the Vercel project

1. `npx vercel@latest login`, then from the **repo root**: `npx vercel@latest link` (Root Directory = repository root, so the root `vercel.json` is used).
2. *Settings -> Functions -> Function Region* = **Frankfurt (`fra1`)**, next to Neon for EU residency and latency.
3. Environment variables (Production; mark secrets **Sensitive**):

| Variable | Value |
| --- | --- |
| `DATABASE_APP_URL` | pooled string as `cyrkil_app` (`...@ep-xxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`) |
| `ANALYTICS_PG_DSN` | `host=ep-xxx.eu-central-1.aws.neon.tech port=5432 dbname=neondb user=cyrkil_readonly password=<RO_PW> sslmode=require` (direct) |
| `DEMO_USER_PASSWORDS` | **Sensitive** JSON, one strong password per demo user: `{"ahmed":"...","karim":"...","admin":"..."}` |
| `SESSION_SECRET` | **Sensitive** session signing key, the only one (`openssl rand -hex 32`); required when sign-in is on, otherwise the app answers `503`. Changing it ends every session |
| `BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD` | API/test login, acts as the signatory `admin`; use a new strong password (`503` on Vercel if no sign-in variable is set) |
| `AI_PROVIDER` | `offline_fixture` (HS matching returns `NEEDS_REVIEW`; translation returns `NOT_TRANSLATED_OFFLINE_FIXTURE`) |
| `AI_FALLBACK_PROVIDER` | Optional provider name or ordered comma-separated list, for example `groq,gemini` with `AI_PROVIDER=cloudflare`. Cloudflare continues to produce embeddings. |
| `GROQ_API_KEYS` | Sensitive, comma-separated Groq API keys. The worker skips keys on cooldown after HTTP 401 or 429 and honors `Retry-After` when supplied. |
| `GROQ_MODEL` | Defaults to `openai/gpt-oss-120b`, the [Groq-recommended replacement](https://console.groq.com/docs/deprecations) for Llama 3.3 70B on free and developer tiers. |
| `SAM_GOV_API_KEY` | Optional; required for `SAM_GOV` live portal search/import (otherwise `SAM_GOV` shows as unavailable; `TED_EU`, `BOAMP_FR`, `WORLD_BANK` need no key) |
| `OUTBOX_WEBHOOK_URL` | Slack incoming webhook (or compatible); unset = delivery disabled |
| `OUTBOX_DISPATCH_TOKEN` | random string, 32+ chars (web -> core-api dispatch) |
| `CRON_SECRET` | a different random string; Vercel sends it on scheduled requests |

   Set `CYRKIL_BFF_SECRET` (same value) on **both** the `web` and `core-api` Vercel services: core-api refuses every request without it in production (`VERCEL_ENV=production`). Do **not** set `CORE_API_URL`, `ANALYTICS_URL`, `AI_WORKER_URL` (bindings), or `GLOBAL_CONFIG` (tunnel mode only), or any owner credentials.
4. Deploy: `npx vercel@latest deploy --prod`

### 9.4 Verify

- `https://<app>.vercel.app/` -> `401` without credentials, the dashboard with them.
- `https://<app>.vercel.app/api/bff/system/ai-worker` (with credentials) -> `200 {"ai_worker":{"status":"ok","provider":"offline_fixture"}}`, proving web -> core-api -> ai-worker over both bindings.
- Live E2E (the suite resets **Neon** before and after because `DATABASE_ADMIN_URL` is set; without it, it would reset the local Docker DB):
  ```powershell
  $env:DATABASE_ADMIN_URL = $OWNER_DIRECT; $env:DATABASE_APP_SYNC_URL = "<direct cyrkil_app string>"
  cd tests; $env:BASE_URL="https://<app>.vercel.app"; $env:BASIC_AUTH_USER="..."; $env:BASIC_AUTH_PASSWORD="..."; $env:DEMO_USER_PASSWORDS='<same JSON as Vercel>'; npx playwright test
  ```

**Sign-in upgrade:** run `uv run alembic upgrade head` (migration `0009`: user credentials, demo usernames `ahmed`/`karim`/`admin`) against Neon before deploying. A signed-in signatory can create more users from the header (`Users`).

**Tender notice refresh:** run `uv run alembic upgrade head` (migration `0010`: notice status, refresh queue, linked awards, buyer merge) before deploying. The `tender-refresh` schedule calls `/api/internal/tender-refresh` every 6 hours with `CRON_SECRET`; it re-checks up to 20 open imported tenders per run at their official source, using `OUTBOX_DISPATCH_TOKEN` towards core-api. The same run first matches up to 5 saved searches (migration `0015`) against the official portals and reports only open notices; a new match raises a `SAVED_SEARCH_MATCH` outbox event. Re-importing a known notice refreshes that tender at once. Test with `npx vercel@latest schedules invoke tender-refresh`.

**Tender archive:** run `uv run alembic upgrade head` (migration `0011`: `tenders.archived_at`/`archived_by`, archived tenders skip the refresh queue) before deploying core-api; deploy core-api before the web.

**Tender items:** run `uv run alembic upgrade head` (migration `0012`: delivery place, item citations and confirmation, uploaded document text) before deploying core-api; deploy core-api and ai-worker before the web. Tenders imported earlier get lots only from a new corrigendum or a new import. Uploaded documents are DOCX or TXT (no PDF); only the text and SHA-256 are kept.

**Outbox delivery:** the `outbox-dispatch` schedule (root `vercel.json`) calls `/api/internal/outbox-dispatch` every 5 minutes (needs Pro: Hobby only allows 15 minutes or slower). Run `uv run alembic upgrade head` (migration `0008`) before deploying. The first runs deliver the existing due `PENDING` backlog, up to 50 events per run. Failed events retry with backoff and become `FAILED` after 5 attempts; delivery is at-least-once. Test with `npx vercel@latest schedules invoke outbox-dispatch`.

**Serverless notes:** the alerts SSE stream is recycled by the BFF every 50 s (`maxDuration` 60) and the browser reconnects silently. The rate limiter and circuit breaker in `core-api` are per function instance. Vercel Services are in Beta.

