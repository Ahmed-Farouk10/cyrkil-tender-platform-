# CYRKIL Tenders

[![ci-cd](https://github.com/Ahmed-Farouk10/cyrkil-tender-platform-/actions/workflows/ci-cd.yml/badge.svg?branch=main)](https://github.com/Ahmed-Farouk10/cyrkil-tender-platform-/actions/workflows/ci-cd.yml)

**Connect → Reason → Audit** for public-sector tenders: ingest an official notice, ground every requirement in the source document, match products and suppliers, and keep the bid locked when the buyer publishes an addendum.

This repository is the proof-of-concept for the CYRKIL *Global Tenders* module. It runs end to end on one simulated EU tender (`TED-2026-418920`, sewage pumping units, badged `SIMULATED TRIAL SEED` everywhere it appears) and is built to the standards the production system will need: tenant isolation in the database, deterministic decisions, and a tamper-evident audit trail.

---

## Why it exists

Bid teams lose tenders to amendments. An addendum changes a certificate requirement, a supplier quietly stops being compliant, and a bid approved against version 1 goes out against version 2. CYRKIL treats that as a hard failure, not a reminder:

- When an addendum lands, the affected suppliers are re-evaluated, the affected bid sections drop to `NEEDS_REAPPROVAL`, and each is assigned to a named reviewer.
- Exporting a bid that was approved on a superseded version returns **`409 STALE_VERSION_APPROVAL_BLOCKED`**, in the API and in the UI.
- Every approval, ingestion and export is written to a SHA-256 hash-chained Evidence Vault that can be re-verified at any time.

## Design principles

| Principle | How it is enforced |
| --- | --- |
| **No LLM makes a decision** | State transitions, eligibility, partner scoring, landed cost and export gating are plain Python/SQL in `core-api`. The AI sidecar only parses, extracts and translates (`offline_fixture` returns `NEEDS_REVIEW` on HS matching and `NOT_TRANSLATED_OFFLINE_FIXTURE` on translation). |
| **Role-gated governance** | Section approvals (`TECHNICAL_OFFER`/`SUPPLIER_SELECTION` → `TECHNICAL_BID_LEAD`, `FINANCIAL_OFFER` → `COMMERCIAL_LEAD`, `ADMINISTRATIVE_FILE` & final export → `AUTHORIZED_SIGNATORY`) read `users.role` from PostgreSQL, never HTTP headers. Clearing missing items on approval logs `acknowledged_missing_items` in `audit_log`. |
| **Nothing is invented** | Every extracted clause carries `(document_version_id, page, clause_ref, verbatim_quote)`. A quote that is not on the cited page is downgraded to `NEEDS_REVIEW`. A closing time or timezone the notice did not publish is flagged as unpublished, never guessed. |
| **Tenants cannot see each other** | Every tenant table has `FORCE ROW LEVEL SECURITY`; the app connects as the non-superuser `cyrkil_app` with a transaction-scoped tenant id. |
| **Money is exact** | `decimal.Decimal` with `ROUND_HALF_UP` and `NUMERIC(18,4)`; no floats anywhere near a price. |
| **Concurrent edits fail loudly** | Bid sections use optimistic locking (`version`); a stale write gets `409 OPTIMISTIC_LOCK_CONFLICT`, never a silent overwrite. |
| **Only official sources** | Live import re-fetches `{portal, external_ref}` server-side (`422` if missing, `502` if unreachable) across TED EU, BOAMP France, World Bank, and SAM.gov (requires `SAM_GOV_API_KEY`). `POST /tenders/import` and `POST /suppliers` require `Idempotency-Key`. |

## Architecture

```mermaid
flowchart LR
  Browser["Browser<br/>(EN/FR, dark/light)"] --> BFF["apps/web<br/>Next.js 16 BFF"]
  BFF -->|"X-Tenant-ID · X-Actor-ID · X-Request-ID"| Core["core-api<br/>FastAPI modular monolith"]
  BFF -->|"read-only"| OLAP["analytics-duckdb"]
  Core --> PG[("PostgreSQL 16 + pgvector<br/>RLS · audit_log · outbox")]
  Core --> AI["ai-worker<br/>parse · cite · translate"]
  MCP["mcp-tender-server<br/>standalone read-only MCP"]
  OLAP -->|"cyrkil_readonly, READ_ONLY attach"| PG
```

The browser only ever talks to `/api/bff/*`. The BFF resolves the session and injects the tenant and actor headers; no backend port is reachable from the client (the Playwright suite asserts this on every run).

| Path | Service | Port |
| --- | --- | --- |
| `apps/web` | Next.js 16 dashboard + BFF | 3000 |
| `services/core-api` | Deterministic core: lifecycle, state machine, costing, audit | 8000 |
| `services/ai-worker` | Bounded AI sidecar with citation guardrails | 8001 |
| `services/mcp-tender-server` | Read-only MCP connector (stdio for agents, HTTP `/mcp` in Docker) | 8002 |
| `services/analytics-duckdb` | Demand vs. awarded analytics over a read-only Postgres attach | 8003 |
| `infra/` | Postgres init, nginx tunnel gateway, Prometheus, Grafana | 5432 · 9090 · 3001 |

Full design: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · decisions and pre-mortem: [`docs/DECISIONS.md`](docs/DECISIONS.md).

## Getting started

Prerequisites: Docker Desktop, [`uv`](https://docs.astral.sh/uv/), Node 22.

```powershell
Copy-Item .env.example .env
docker compose --profile app up -d --build

# first run on an empty database only
cd services/core-api
uv run alembic upgrade head
uv run python -m app.seed.trial_seed
cd ../..
```

Open <http://127.0.0.1:3000>. To replay the demo from a clean state at any point:

```powershell
cd services/core-api; uv run python -m app.seed.reset_trial; cd ../..
```

**The walkthrough:** approve the v1 bid sections → ingest Addendum v2 (`IEC 60034-30-1 IE4` becomes mandatory) → HydroForge flips to `NON_COMPLIANT` → official export is blocked with a `409` card → re-approve on v2 → export unlocks → verify the Evidence Vault chain → review Market Intelligence, where requested quantities, proven awards and analytical inference are kept visibly separate.

## Testing

The suite follows the pyramid, and every level runs against real Postgres rather than mocks. Each suite resets the trial tender before and after it runs, so they can be run in any order.

| Level | Location | What it proves |
| --- | --- | --- |
| Unit + service integration | `services/*/tests` | Guardrails, scoring, costing, the full S1–S6 lifecycle, read-only analytics |
| Integration | `tests/integration` | A real concurrent race between a stale approval and the addendum (both interleavings exercised), RLS on every tenant table, write rejection for the analytics role |
| Contract | `tests/contract` | OpenAPI snapshot stability, the `409` error schema, the BFF diff envelope, AI citation and `NEEDS_REVIEW` contracts |
| End to end | `tests/e2e` (Playwright) | The full walkthrough above, plus theme and language toggles, zero console errors, zero 5xx, no direct backend calls |

```powershell
cd services/core-api; uv run --extra dev python -m pytest -q; cd ../..
uv run --project services/core-api --extra dev python -m pytest -q tests/integration tests/contract
cd tests; npm ci; npx playwright install chromium; npx playwright test; cd ..   # needs sign-in on, see docs/RUNBOOK.md
```

On Windows, use `python -m pytest` (Smart App Control blocks the `pytest.exe` shim) and run the DuckDB tests inside their container. The exact commands are in [`docs/RUNBOOK.md`](docs/RUNBOOK.md) §7.

## CI/CD

[`.github/workflows/ci-cd.yml`](.github/workflows/ci-cd.yml) runs on every push and pull request:

1. **Lint:** ruff, hard errors only.
2. **Service tests:** pytest for all four Python services against a `pgvector/pgvector:pg16` service container.
3. **Web:** `tests/*.check.ts` unit checks (`tsx`), `tsc --noEmit`, and `next build`, with dependency and build caching.
4. **Full stack:** the integration and contract suites plus Playwright, against the complete Docker Compose stack.
5. **Security:** gitleaks over the full history, `npm audit`, and `pip-audit`.

`deploy-production` is Phase 2 work. It only runs on a manual dispatch with an environment approval, and it fails closed until a real target exists.

## Observability

```powershell
docker compose -f docker-compose.yml -f docker-compose.observability.yml --profile app up -d
```

Prometheus scrapes `core-api` and `ai-worker`. Grafana (`:3001`) provisions the **CYRKIL Layer 09 — Operations & Governance Control Tower** dashboard, which shows export-gate blocks, optimistic-lock conflicts, guardrail downgrades and request latency.

## Deployment

- **Vercel (all services):** [`vercel.json`](vercel.json) deploys `web` as the only public service, behind HTTP Basic Auth. `core-api`, `analytics-duckdb` and `ai-worker` stay internal and are reachable only through service bindings, so tenant headers can never be sent from the internet. The data lives in Neon Postgres in Frankfurt, for EU data residency. Pushes to `main` never auto-deploy. See [`docs/RUNBOOK.md`](docs/RUNBOOK.md) §9.
- **Local-first control tower:** the full Docker Compose stack with Prometheus and Grafana, plus an optional Cloudflare tunnel mode that serves a Vercel-hosted frontend from a local backend. See §6–§8.

## Status and known limits

This is a POC, and these are the deliberate gaps:

- **Data:** one simulated trial tender and two tenants, alongside live TED EU, BOAMP France, World Bank, and SAM.gov notices re-fetched server-side by `{portal, external_ref}` (`SAM_GOV` requires `SAM_GOV_API_KEY`, otherwise it shows as unavailable).
- **Authentication:** per-user sign-in (three demo users with env passwords, plus signatory-created database users) and a Basic Auth admin login for API clients; there is no SSO, password reset or account deactivation yet.
- **Outbox & MCP:** `outbox_events` rows are recorded transactionally and delivered to a webhook by a Vercel Schedule when `OUTBOX_WEBHOOK_URL` is configured (see the runbook); local Docker runs no scheduler. `mcp-tender-server` is standalone for external MCP clients and is not called by `core-api` or `apps/web`.
- **Sanctions & offline AI:** `screen_sanctions_entity` uses `SIMULATED_TRIAL_REGISTRY` (`NEEDS_REVIEW`, never `CLEAR`). With `AI_PROVIDER=offline_fixture`, HS matching returns `NEEDS_REVIEW` and translation returns `NOT_TRANSLATED_OFFLINE_FIXTURE`.
- **Live alerts & deploy:** the quick tunnel does not carry SSE; `deploy-production` is Phase 2 work (see [`docs/ROADMAP.md`](docs/ROADMAP.md)).

## Repository conventions

- [`AGENTS.md`](AGENTS.md) is the single source of truth for architecture rules. It is shared by the human team and the AI coding agents working in this repo.
- UI work follows [`design/DESIGN_SYSTEM.md`](design/DESIGN_SYSTEM.md).
- Migrations (`0001`–`0007`) live in `services/core-api/alembic/versions` and always run as the admin role, never as `cyrkil_app`.
