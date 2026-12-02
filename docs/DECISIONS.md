# CYRKIL Tenders — Architecture Decisions, Pre-Mortem & Deferred Scale

> **Status:** Accepted Baseline (Phase A & Phase B)  
> **Related:** [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`ROADMAP.md`](./ROADMAP.md) · [`RUNBOOK.md`](./RUNBOOK.md) · [`AGENTS.md`](../AGENTS.md)

---

## 1. Architecture Decision Records (ADRs 001–006)

### ADR-001: FastAPI Modular Monolith + Next.js 16 BFF
- **Context:** Tender compliance, addendum cascades, and landed-cost calculations require atomic database transactions and strict auth boundaries without premature microservice sprawl.
- **Decision:** Run `services/core-api` as a Python 3.12 FastAPI Modular Monolith (`Repository -> Service -> Router` layering, `asyncpg` pool, `selectinload` eager loading) fronted by `apps/web` (Next.js 16 App Router BFF). The browser **never** calls `core-api`, `ai-worker`, or `mcp-tender-server` directly.
- **Consequences:** Single-transaction ACID guarantees across state transitions, audit logs, and outbox events; zero client-side header spoofing (`X-Tenant-ID`, `X-Actor-ID`, `X-Actor-Role` injected server-side by BFF); clean module boundaries allow future extraction if a single domain becomes a bottleneck.

### ADR-002: PostgreSQL 16 `FORCE ROW LEVEL SECURITY` + Non-Superuser `cyrkil_app`
- **Context:** Multi-tenant procurement data (pricing, supplier certificates, bid drafts) carries high confidentiality risk if a missing `WHERE tenant_id = ...` clause leaks rival bidder data.
- **Decision:** Every tenant-scoped table enforces `tenant_id UUID NOT NULL`, `ENABLE ROW LEVEL SECURITY`, and `FORCE ROW LEVEL SECURITY`. Runtime connections execute exclusively as non-superuser `cyrkil_app` (never `postgres`), with `SET LOCAL app.current_tenant_id` bound per transaction.
- **Consequences:** Tenant isolation is enforced by the database engine itself, even against buggy ORM queries. Alembic migrations run separately under `DATABASE_ADMIN_URL` so schema DDL remains decoupled from runtime queries.

### ADR-003: Append-Only SHA-256 Evidence Vault + Transactional Outbox
- **Context:** Public procurement audits require cryptographic proof of *who* approved *which* tender version *when*, and deadline reminders must never fire for superseded tender versions.
- **Decision:** All state transitions, addendum ingestions, and approvals append to `audit_log` (protected by a `BEFORE UPDATE OR DELETE` PostgreSQL immutability trigger and linked via SHA-256 `prev_hash` -> `record_hash`) and `outbox_events` in the **same DB transaction**. Superseded deadline reminders transition atomically to `CANCELLED`.
- **Consequences:** Any post-hoc tampering is immediately detected by `GET /api/v1/tenders/{id}/audit-log/verify`, and outbox events never drift from committed database state.

### ADR-004: Exact `decimal.Decimal` Costing & Weighted Scoring
- **Context:** Binary floating-point arithmetic introduces rounding drift in multi-currency Incoterms 2020 landed-cost calculations, customs duties, and consortium partner scores.
- **Decision:** All monetary, FX, duty, and weighted-score calculations use Python `decimal.Decimal` (`ROUND_HALF_UP`) backed by PostgreSQL `NUMERIC(18,4)`. Binary `float` is forbidden in financial/scoring modules.
- **Consequences:** Reproducible cent-exact totals (`INITIAL_ESTIMATE` vs `CONFIRMED_QUOTE`) and deterministic partner rankings (`Stage 1` hard eligibility filter -> `Stage 2` weighted score).

### ADR-005: Bounded Python AI Sidecar + Citation Guardrail (`NEEDS_REVIEW`)
- **Context:** LLMs hallucinate clause references, HS codes, and compliance equivalences if allowed to mutate bid state or emit uncited extractions.
- **Decision:** Isolate AI parsing, RAG (`pgvector` read-only), and translation in `services/ai-worker`. Every extracted clause/BOQ item requires `(document_version_id, page_number, clause_ref, verbatim_quote)` verified against parsed page text and confidence `>= 0.80`; otherwise `guardrails.py` forces `verification_status = "NEEDS_REVIEW"`. Every AI output carries `AI SYSTEM — NOT A HUMAN`.
- **Consequences:** `ai-worker` has zero write access to tender/bid state; deterministic engines in `core-api` remain 100% auditable.

### ADR-006: Read-Only MCP Connector + SSRF Allowlist
- **Context:** Fetching official tender notices and tariff schedules from external portals introduces ToS, mutation, and Server-Side Request Forgery (SSRF) risks.
- **Decision:** `services/mcp-tender-server` exposes strictly read-only MCP tools (`list_tenders`, `get_tender_notice`, `get_tender_document`, `get_addendum_notice`, `lookup_hs_tariff`, `get_source_coverage`, `search_ted_live`, `screen_sanctions_entity`). Outbound HTTP enforces an explicit HTTPS host allowlist and blocks private/loopback/link-local IP ranges. Only official APIs, OCDS feeds, and user-uploaded BYOT documents are permitted.
- **Consequences:** Zero unauthorized scraping, zero accidental bid submissions via MCP, and defense-in-depth against SSRF.

---

## 2. Pre-Mortem: Top 5 Procurement & AI Failure Modes

| # | Failure Mode | Impact | Mandatory Mitigation |
| --- | --- | --- | --- |
| **1** | **Missed addendum / stale bid export** | Bid submitted against superseded v1 specs (e.g., `IE3` instead of `IE4`), causing automatic disqualification. | Addendum v2 ingests under same `tender.id`, cascades `APPROVED -> NEEDS_REAPPROVAL`, invalidates non-compliant suppliers, cancels stale outbox alerts, and blocks `POST /bids/export` with `HTTP 409 Conflict` (`STALE_VERSION_APPROVAL_BLOCKED`). |
| **2** | **Cross-tenant RLS leak** | Competitor views rival pricing, supplier quotes, or draft enquiries. | `FORCE ROW LEVEL SECURITY` on all tenant tables, non-superuser `cyrkil_app`, `SET LOCAL app.current_tenant_id`, and dual-tenant (`CYRKIL Demo Bidder SAS` vs `Acme Rival SARL`) isolation tests. |
| **3** | **LLM hallucinated clause/HS match or false substitute compliance** | Uncertified or wrong-HS equipment marked compliant. | `ai-worker` cannot mutate state; `guardrails.py` verifies `verbatim_quote` on `page_number` or forces `NEEDS_REVIEW`; compliance & substitute checks run exclusively in deterministic `core-api`. |
| **4** | **Unpublished timezone / deadline guessing** | System assumes `23:59 UTC` for an unpublished local deadline, causing missed submission. | `closing_time_published` and `timezone_published` booleans; when `false`, service emits explicit `deadline_warning` and never defaults to `23:59` or `UTC`. |
| **5** | **Unauthorized scraping / ToS violation or SSRF** | IP ban, legal exposure, or internal network probing via crafted URLs. | Zero scraping policy (official APIs/OCDS/BYOT only); `mcp-tender-server` enforces HTTPS host allowlist and blocks RFC1918/loopback/link-local IPs. |

---

## 3. System Constraints & Non-Negotiables

1. **Browser Isolation:** Browser communicates only with Next.js `/api/bff/*`; never directly with `core-api`, `ai-worker`, or `mcp-tender-server`.
2. **Deterministic Core:** Zero LLM calls in state transitions, compliance, scoring, costing, or export gates.
3. **Optimistic Locking & Idempotency:** `version` column on mutable aggregates + `Idempotency-Key` backed by `idempotency_keys` on mutating endpoints.
4. **Resilience Primitives:** `X-Request-ID` structured JSON logging, strict `HTTP_TIMEOUT_SECONDS`, exponential backoff + jitter, circuit breaker (`CB_FAILURE_THRESHOLD`, `CB_RECOVERY_SECONDS`), CORS (`ALLOWED_CORS_ORIGINS`), and rate-limiting (`RATE_LIMIT_RPM`).
5. **Sanctions & Seed Transparency:** Suppliers/partners default to `NEEDS_REVIEW`; trial seed `TED-2026-418920` is explicitly badged `SIMULATED TRIAL SEED`.

---

## 4. Deferred Scale Register (Phase 2 Cloud Triggers)

Phase A & Phase B intentionally run on Docker Compose + single-node PostgreSQL 16 + FastAPI Modular Monolith to maximize iteration speed and correctness. The following Phase 2 cloud concerns are **explicitly postponed** until their quantitative adoption triggers are met:

| Deferred Concern | Why Postponed in Phase A / B | Quantitative Adoption Trigger (Phase 2) |
| --- | --- | --- |
| **Kubernetes (EKS/GKE)** | Docker Compose handles 5–7 local/staging containers with zero control-plane overhead. | `> 3` independent autoscaling services OR `> 99.9%` multi-node HA SLA required by paying enterprise tenants. |
| **Terraform / IaC** | Single-host Docker environment has no cloud VPC/IAM topology to provision. | First managed cloud staging/production environment provisioned (AWS/GCP/Azure). |
| **Helm Charts** | No Kubernetes cluster exists in Phase A/B. | Adopted alongside Kubernetes when `> 2` environments (staging + prod) require templated K8s releases. |
| **DB Sharding** | Single PostgreSQL 16 instance easily handles hundreds of thousands of tenders/clauses. | Single-tenant or total DB size `> 500 GB` OR write IOPS sustained `> 70%` of vertical instance ceiling. |
| **Read Replicas** | Phase B DuckDB (`READ_ONLY` attach) + `asyncpg` pooling + `GIN` indexes suffice for current read load. | Read-query p95 latency `> 250 ms` under `> 200` concurrent users or analytical queries impacting OLTP CPU `> 60%`. |
| **Multi-Region Active-Active** | Procurement deadlines are anchored to `closing_at_utc` + `ZoneInfo`; single-region deployment avoids split-brain. | Contractual data-residency mandate (e.g., EU + KSA/US sovereign regions) OR RPO/RTO `< 60 s` across regions. |
| **SAGA Orchestration** | All core workflows execute inside single ACID PostgreSQL transactions + `outbox_events`. | Extraction of a domain into a separate service with its own database requiring distributed compensating transactions. |
| **gRPC** | Internal JSON/HTTP (`core-api <-> ai-worker`) is debuggable, schema-validated (Pydantic v2), and low-volume. | Inter-service RPC rate `> 2,000 req/s` OR payload serialization overhead `> 15%` of request latency. |
| **OIDC / KMS** | Local BFF session context + `.env` dev secrets suffice for Phase A/B trial verification. | First external pilot/production tenant onboarding requiring SSO (Okta/Entra ID) and envelope-encrypted KMS secrets. |
| **WAF / CDN** | Local/VPC-only traffic; Next.js BFF + `RATE_LIMIT_RPM` + `ALLOWED_CORS_ORIGINS` handle Phase A/B. | Public internet exposure with `> 10` active tenant organizations or edge DDoS/bot mitigation requirements. |
| **Chaos Engineering** | Unit/integration fault-injection tests cover circuit breakers, timeouts, and DB rollbacks. | Multi-node Kubernetes production footprint with dedicated SRE on-call rotation. |
