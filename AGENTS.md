# AGENTS.md — Shared Project & Dual-Agent Rules

Single source of truth for **Google Antigravity** and **Claude Code** inside `cyrkil-tender-platform-`. Keep this file strictly **under 150 lines**.

## Project & Reference Docs

- **Master Architecture:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- **ADRs, Pre-Mortem & Deferred Scale:** [`docs/DECISIONS.md`](docs/DECISIONS.md)
- **Phased Delivery Roadmap:** [`docs/ROADMAP.md`](docs/ROADMAP.md)
- **Operations & Verification Runbook:** [`docs/RUNBOOK.md`](docs/RUNBOOK.md)
- **Concept & POC Brief:** [`docs/CONCEPT_REVIEW_AND_POC_BRIEF.md`](docs/CONCEPT_REVIEW_AND_POC_BRIEF.md)
- **Design System:** All UI work must follow [`design/DESIGN_SYSTEM.md`](design/DESIGN_SYSTEM.md) (dark `#080c14` + light `#f3f5fa`, `EN`/`FR` switcher, `INGEST → RETRIEVE → ACT → AUDIT` stepper, `Connect → Reason → Audit`, **Evidence Vault**, and `AI SYSTEM — NOT A HUMAN` badges).

## Tech Stack (Locked)

- **Frontend & BFF:** Next.js 16 (Active LTS, App Router, TypeScript) + Tailwind CSS v4 (`apps/web`)
- **Core Backend:** Python 3.12 + FastAPI Modular Monolith, SQLAlchemy 2.0 (`asyncpg` pool), Alembic, Pydantic v2, `decimal.Decimal` (`services/core-api`)
- **Database:** PostgreSQL 16 + `pgvector` with `FORCE ROW LEVEL SECURITY` (`cyrkil_app` non-superuser)
- **AI Sidecar:** Isolated Python 3.12 service (`services/ai-worker`)
- **Tender Connector:** Local read-only MCP server (`services/mcp-tender-server`) with TED Search API v3, BOAMP, HS tariffs, and sanctions screening
- **Phase B (after Phase A passes):** DuckDB read-only analytics (`services/analytics-duckdb`), Prometheus + Grafana, Playwright E2E, GitHub Actions CI/CD (deploy gated)

## Non-Negotiable Architecture Boundaries

1. **Strict Next.js 16 BFF Contract:** The browser ONLY talks to Next.js `/api/bff/*`. The browser NEVER calls `core-api`, `ai-worker`, or `mcp-tender-server` directly. Next.js BFF resolves the authenticated session and injects `X-Tenant-ID`, `X-Actor-ID`, `X-Actor-Role`, and `X-Request-ID`.
2. **Clean Code Modular Boundary:** Enforce `Repository -> Service -> Router` layering with strict Python/TypeScript typing. Zero business logic or SQL in FastAPI routers; zero LLM calls in deterministic services.
3. **Zero LLM Decisions in Deterministic Core:** State transitions, eligibility filtering, partner scoring, landed-cost math, cert-expiry checks, addendum invalidation, and export blocking MUST be deterministic Python/SQL—never delegated to an LLM.
4. **State Machine & Hard Export Gate:** Tenders/bid sections follow `DRAFT` | `IN_REVIEW` | `APPROVED` | `NEEDS_REAPPROVAL` | `BLOCKED` with Optimistic Locking (`version`) and a mandatory `HTTP 409 Conflict` gate blocking export of stale pre-addendum versions.
5. **Multi-Tenant RLS Isolation:** Every tenant-scoped table MUST have `tenant_id UUID NOT NULL`, `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, and execute under `cyrkil_app` with transaction-scoped `SET LOCAL app.current_tenant_id`.
6. **Timezone-Safe Deadlines:** Store `closing_at_utc` + IANA `buyer_timezone` + `closing_time_published` / `timezone_published` flags. Never guess missing times or timezones.
7. **Exact Financial Math:** Use `decimal.Decimal` (`ROUND_HALF_UP`) and PostgreSQL `NUMERIC(18,4)` for all costs, FX, duties, and scores. Never use `float` for money.
8. **AI Sidecar Guardrail:** `ai-worker` is limited to parsing, RAG HS/clause extraction with `(document_version_id, page, clause_ref, verbatim_quote)` citations, and translation. Unverified fields MUST become `NEEDS_REVIEW`.
9. **Zero Unauthorized Scraping Policy:** Ingest only from official APIs (e.g. TED API v3, BOAMP), OCDS feeds, or user-uploaded BYOT documents. `mcp-tender-server` is strictly read-only and enforces an SSRF host allowlist.
10. **Sanctions & Seed Transparency:** Suppliers/partners default `sanctions_screening_status` to `NEEDS_REVIEW`. Trial seed `TED-2026-418920` (CPV `42122220-8`, HS `8413.70`, Addendum v2 `IEC 60034-30-1 IE4`) MUST be badged `SIMULATED TRIAL SEED`.
11. **Append-Only Evidence Vault & Outbox:** State changes, addenda, and approvals write to append-only SHA-256 hash-chained `audit_log` and `outbox_events` in the same DB transaction.
12. **Resilience & Idempotency:** Enforce `Idempotency-Key` on mutating ingest/transition/export endpoints, `X-Request-ID` structured JSON logs, strict HTTP timeouts, backoff+jitter, and circuit breakers.

## Dual-Agent Governance (Antigravity + Claude Code)

- **Shared Rules:** Keep all shared rules in `AGENTS.md` (<150 lines). `CLAUDE.md` imports `@AGENTS.md` on line 1; never duplicate rules in `CLAUDE.md` or edit `ag-kit` files in `../.agents/rules/`.
- **Skills & MCP Sync:** Mirror only custom project skills into `.claude/skills/`. Keep `../.agents/mcp_config.json`, `../.mcp.json`, and `.mcp.json` identical; never commit real secrets.

## Verification

Run from `D:\Work\Cyrkil`:

```powershell
python .agents/scripts/validate_kit.py
python .agents/scripts/checklist.py .
```
