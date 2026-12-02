# CYRKIL Tenders — Phased Delivery Roadmap

> **Related:** [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`DECISIONS.md`](./DECISIONS.md) · [`RUNBOOK.md`](./RUNBOOK.md)

Delivery is strictly gated: **Phase A must pass all verification checks before any Phase B work begins**, and **Phase 2 Cloud Scale** items remain deferred until their quantitative triggers in [`DECISIONS.md`](./DECISIONS.md#4-deferred-scale-register-phase-2-cloud-triggers) are reached.

---

## Phase A — Foundation, Deterministic Core & Trial Workspace

**Goal:** Deliver an end-to-end, RLS-isolated, auditable tender workspace proving the `TED-2026-418920` (`SIMULATED TRIAL SEED`) v1 -> v2 addendum workflow.

1. **Infrastructure & Database Foundation (Session 2)**
   - `docker-compose.yml` (`postgres`, `core-api`, `ai-worker`, `mcp-tender-server`, `web`), `.env.example`, `infra/postgres/init.sql` (`pgvector`, `cyrkil_app`, `cyrkil_readonly`).
   - Alembic migrations (`0001..0003`): all ERD tables (`tenants`, `users`, `buyers`, `tenders`, `tender_versions`, `tender_documents`, `tender_clauses` with `search_tsv` GIN index, `boq_items` with HS/CPV/UNSPSC/NAICS, `suppliers` & `local_partners` with `lei_or_reg_number`, `idempotency_keys`, `audit_log` with immutability trigger, `outbox_events`), `ENABLE`/`FORCE ROW LEVEL SECURITY`.
   - Read-only `services/mcp-tender-server` with SSRF host allowlist and dual-agent MCP config sync.
   - Idempotent `trial_seed.py` (`TED-2026-418920`, `HydroForge` vs `AquaCore`, 3 local partners, `Acme Rival SARL` isolation tenant).
2. **Deterministic Core & AI Sidecar (Session 3)**
   - `Repository -> Service -> Router` modular monolith with `asyncpg` pool, `selectinload`, `X-Request-ID` structured JSON logs, `/healthz`, `/readyz`, `/api/v1/tenders/search?q=...`, `Idempotency-Key`, CORS, rate-limit, timeouts, backoff+jitter, and circuit breaker.
   - State machine (`DRAFT` -> `IN_REVIEW` -> `APPROVED` -> `NEEDS_REAPPROVAL` -> `BLOCKED`), optimistic locking (`version`), addendum v2 cascade, and `HTTP 409 Conflict` export gate.
   - `ZoneInfo` timezone-safe deadlines, exact `decimal.Decimal` landed-cost & partner scoring, SHA-256 audit chain verifier, and `services/ai-worker` with `NEEDS_REVIEW` citation guardrail.
3. **CYRKIL-Branded Next.js 16 BFF & UI (Session 4)**
   - `apps/web` strict BFF (`/api/bff/*` injecting `X-Tenant-ID`, `X-Actor-ID`, `X-Actor-Role`, `X-Request-ID`).
   - Dark `#080c14` / Light `#f3f5fa` theme toggle, `EN`/`FR` switcher, `INGEST -> RETRIEVE -> ACT -> AUDIT` stepper, `AI SYSTEM — NOT A HUMAN` badges, Addendum Diff viewer, and Evidence Vault drawer.
   - **Phase A Gate:** All 5 containers healthy; unit + API tests pass (RLS, `409` gate, `Decimal` math, TZ warnings, citation guardrail).

---

## Phase B — Analytics, Observability, Full QA & Gated CI/CD

**Goal:** Add read-only analytical reporting, metrics/dashboards, full-stack E2E verification, and CI automation—only after Phase A Gate passes.

1. **Read-Only DuckDB Analytics (`services/analytics-duckdb`)**
   - `ATTACH` PostgreSQL via `cyrkil_readonly`; expose `GET /api/v1/analytics/demand-vs-awarded` with explicit scope/period disclaimers.
2. **Prometheus + Grafana Observability**
   - `docker-compose.observability.yml`, `/metrics` scrape targets on `core-api` and `ai-worker`, and `cyrkil-tenders.json` dashboard.
3. **Integration, Contract & Playwright E2E Tests**
   - `tests/integration/`, `tests/contract/` (OpenAPI + BFF parity), and `tests/e2e/` (Gates G1–G7: v1 ingest -> approve -> v2 addendum -> `409` block -> named re-approval -> export + theme/i18n).
4. **GitHub Actions CI/CD (`.github/workflows/ci-cd.yml`)**
   - Lint -> Unit -> Integration -> Contract -> E2E -> Docker Build; `deploy` job explicitly gated (`if: false` / manual Future Work).

---

## Phase 2 — Cloud Scale (Trigger-Gated Future Work)

Triggered **only** when quantitative thresholds in [`DECISIONS.md`](./DECISIONS.md#4-deferred-scale-register-phase-2-cloud-triggers) are crossed:
- **Identity & Secrets:** OIDC SSO (Okta/Entra ID) + cloud KMS envelope encryption.
- **Edge & Infrastructure:** Terraform + WAF/CDN + managed PostgreSQL (read replicas / sharding if triggered).
- **Orchestration & Resilience:** Kubernetes + Helm + gRPC + SAGA + Chaos Engineering.
