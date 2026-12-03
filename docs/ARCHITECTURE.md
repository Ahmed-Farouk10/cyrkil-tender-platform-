# CYRKIL Tenders — Master Architecture Plan

> **Module:** CYRKIL Intelligence · Global Tenders (*Connect → Reason → Audit*)  
> **Status:** Master Architecture Specification (Pre-Implementation `/plan`)  
> **Concept & POC Brief:** [`CONCEPT_REVIEW_AND_POC_BRIEF.md`](./CONCEPT_REVIEW_AND_POC_BRIEF.md)  
> **ADRs & Pre-Mortem:** [`DECISIONS.md`](./DECISIONS.md) · **Roadmap:** [`ROADMAP.md`](./ROADMAP.md) · **Runbook:** [`RUNBOOK.md`](./RUNBOOK.md)  
> **Design System:** [`design/DESIGN_SYSTEM.md`](../design/DESIGN_SYSTEM.md)  
> **Workspace Rules:** [`AGENTS.md`](../AGENTS.md)

---

## 1. System Overview & Trust Boundaries

CYRKIL Tenders is structured around a strict separation between **Deterministic Compliance & Financial Execution** (`services/core-api`), **Bounded AI Document Intelligence** (`services/ai-worker`), and **Read-Only External/Document Connectivity** (`services/mcp-tender-server`), fronted by a **Next.js 16 BFF & Dashboard** (`apps/web`).

### 1.1 High-Level Architecture Diagram

```mermaid
flowchart TB
  Browser["Browser Client (CYRKIL UI — Dark/Light, EN/FR)"]
  WebBFF["apps/web — Next.js 16 App Router & BFF"]
  CoreAPI["services/core-api — Python 3.12 + FastAPI Modular Monolith (Deterministic Core)"]
  Postgres["PostgreSQL 16 + pgvector (RLS cyrkil_app, Audit Log, Outbox)"]
  AIWorker["services/ai-worker — Isolated Python 3.12 AI Sidecar (Parse, RAG, Translate)"]
  MCPServer["services/mcp-tender-server — Local Read-Only MCP Connector"]

  Browser -->|"HTTPS / Session Cookie"| WebBFF
  WebBFF -->|"X-Tenant-ID, X-Actor-ID, X-Request-ID"| CoreAPI
  CoreAPI -->|"SQLAlchemy Async + SET LOCAL app.current_tenant_id"| Postgres
  CoreAPI -->|"Internal HTTP + Strict JSON Schema"| AIWorker
  MCPServer["services/mcp-tender-server — Standalone Read-Only MCP Connector"]
  AIWorker -->|"pgvector Read-Only Similarity Lookup"| Postgres

  subgraph PhaseB ["Phase B — Post-Phase-A Verification Additions"]
    direction TB
    DuckDB["services/analytics-duckdb (READ_ONLY Postgres Attach)"]
    Obs["Prometheus + Grafana Observability"]
    CICD["GitHub Actions CI/CD (Deploy Gated: Future Work)"]
  end

  WebBFF -.->|"Phase B: ANALYTICS_URL read-only GET (/analytics/demand, /analytics/awards)"| DuckDB
  DuckDB -.->|"cyrkil_readonly"| Postgres
  Obs -.->|"Scrape /metrics"| CoreAPI
  Obs -.->|"Scrape /metrics"| AIWorker
```

### 1.2 Service Responsibility Matrix

| Component | Allowed Responsibilities | Strictly Forbidden |
| --- | --- | --- |
| **`apps/web` (Next.js 16 BFF)** | Render CYRKIL UI (`DESIGN_SYSTEM.md`), manage per-user sign-in sessions, inject `X-Tenant-ID`/`X-Actor-ID`/`X-Request-ID`, re-fetch live notices server-side (`TED_EU`, `BOAMP_FR`, `WORLD_BANK`, `SAM_GOV`), proxy BFF API routes. | Direct DB queries, business logic, trusting client-supplied `X-Tenant-ID` or notice payloads, bypassing `409 Conflict` export gates. |
| **`services/core-api` (FastAPI Monolith)** | Unified tender lifecycle, state machine, DB-backed role checks (`users.role`, never headers), optimistic locking, addendum cascade, cert-expiry & sanctions checks, partner scoring, `Decimal` landed-cost math, timezone-safe deadlines, SHA-256 audit log, outbox recording and webhook dispatch, hard `409` export gate. | Delegating any approval, compliance, scoring, or financial calculation to an LLM; trusting HTTP role headers; using `float` for money. |
| **`services/ai-worker` (Python Sidecar)** | PDF/BOQ layout parsing, RAG HS-code/clause extraction with mandatory citations, EN/FR/AR translation, strict Pydantic + citation guardrail (`NEEDS_REVIEW` fallback; `offline_fixture` returns `NEEDS_REVIEW` / `NOT_TRANSLATED_OFFLINE_FIXTURE`). | Mutating tender/bid state, writing to `audit_log` or `bid_sections`, approving suppliers, guessing missing deadlines. |
| **`services/mcp-tender-server` (MCP)** | Standalone read-only MCP server for external agents (TED EU notices, PDFs, addenda, HS tariff schedules, source coverage, simulated trial sanctions); not called by `core-api` or `apps/web`. | Any write/mutation tools, submitting bids/enquiries, bypassing source ToS. |
| **`services/analytics-duckdb` (Phase B)** | Read-only analytical aggregations (demand vs. awarded quantities with explicit scope/period disclaimers), called **only** server-to-server by the BFF (`/api/bff/analytics/*` → `ANALYTICS_URL`). Attaches Postgres `READ_ONLY` as `cyrkil_readonly` over non-tenant `market_award_records`. | Writing to transactional tables, altering RLS state, being called by the browser or by `core-api`. |

---

## 2. Monorepo Directory Tree

```text
cyrkil-tender-platform-/
├── .env.example
├── docker-compose.yml                      # Phase A: postgres, core-api, ai-worker, mcp-tender-server, web
├── docker-compose.observability.yml        # Phase B: prometheus, grafana, analytics-duckdb
├── Makefile
├── design/
│   ├── DESIGN_SYSTEM.md
│   ├── tokens.json
│   └── screenshots/
├── docs/
│   ├── ARCHITECTURE.md                     # This master architecture plan
│   └── CONCEPT_REVIEW_AND_POC_BRIEF.md
├── infra/
│   ├── postgres/
│   │   └── init.sql                        # pgvector extension, cyrkil_app (non-superuser), cyrkil_readonly
│   └── observability/                      # Phase B
│       ├── prometheus.yml
│       └── grafana/
│           ├── provisioning/
│           └── dashboards/
│               └── cyrkil-tenders.json
├── apps/
│   └── web/                                # Next.js 16 App Router + Tailwind CSS v4 + BFF
│       ├── Dockerfile
│       ├── package.json
│       ├── next.config.ts
│       ├── playwright.config.ts            # Phase B E2E runner config
│       └── src/
│           ├── styles/
│           │   └── globals.css             # Exact tokens from design/DESIGN_SYSTEM.md
│           ├── lib/
│           │   ├── auth-context.ts         # Session -> X-Tenant-ID / X-Actor-ID / X-Actor-Role
│           │   ├── api-client.ts
│           │   └── i18n.ts                 # EN / FR microcopy dictionary
│           ├── app/
│           │   ├── layout.tsx              # Plus Jakarta Sans, Inter, JetBrains Mono + data-theme="dark"
│           │   ├── page.tsx                # Redirects / renders Unified Tender Command Center
│           │   ├── tenders/[id]/page.tsx   # Main Tender Workspace (Readiness, Suppliers, Diff, Draft, Audit)
│           │   └── api/bff/                # BFF route handlers (zero direct DB access)
│           │       ├── tenders/
│           │       ├── suppliers/
│           │       ├── partners/
│           │       ├── bids/
│           │       └── analytics/          # Phase B
│           └── components/
│               ├── HeaderBar.tsx           # CYRKIL mark, EN/FR toggle, ◐ theme toggle, INGEST -> RETRIEVE -> ACT -> AUDIT
│               ├── AiDisclosureBadge.tsx   # Explicit "AI SYSTEM — NOT A HUMAN" badge
│               ├── BidNoBidCard.tsx
│               ├── SupplierComparisonTable.tsx
│               ├── PartnerScoringPanel.tsx
│               ├── AddendumDiffViewer.tsx  # Side-by-side v1 vs v2 + Named Reviewer Re-Approval Lock
│               ├── DraftBidChecklist.tsx   # Missing docs/signatures + Draft Enquiry modal
│               └── EvidenceVaultDrawer.tsx # Append-only SHA-256 Evidence Vault audit view
├── services/
│   ├── core-api/                           # Python 3.12 + FastAPI Modular Monolith
│   │   ├── Dockerfile
│   │   ├── pyproject.toml
│   │   ├── alembic.ini
│   │   ├── alembic/
│   │   │   └── versions/
│   │   │       ├── 0001_initial_schema.py
│   │   │       ├── 0002_rls_and_audit_triggers.py
│   │   │       ├── 0003_pgvector_indexes.py
│   │   │       ├── 0004_competitor_enhancements_and_idempotency.py
│   │   │       ├── 0005_audit_truncate_guard.py
│   │   │       ├── 0006_market_award_records.py
│   │   │       └── 0007_bid_enquiry_created_at.py
│   │   ├── app/
│   │   │   ├── main.py
│   │   │   ├── config.py
│   │   │   ├── db/
│   │   │   │   ├── session.py              # Async engine + cyrkil_app connection
│   │   │   │   ├── rls.py                  # SET LOCAL app.current_tenant_id dependency
│   │   │   │   └── models.py
│   │   │   ├── modules/
│   │   │   │   ├── tenants/
│   │   │   │   ├── tenders/                # Unified tender, versions, addendum cascade, deadlines
│   │   │   │   ├── documents/              # SHA-256 vault, restricted-ref mode
│   │   │   │   ├── compliance/             # State machine, optimistic locking, 409 export gate
│   │   │   │   ├── suppliers/              # Cert expiry, factory/trader role, sanctions gate
│   │   │   │   ├── partners/               # Hard filter + weighted Decimal consortium scoring
│   │   │   │   ├── costing/                # Exact Decimal Incoterms 2020 landed-cost engine
│   │   │   │   ├── bids/                   # Bid sections, draft builder, draft enquiries
│   │   │   │   ├── audit/                  # Append-only SHA-256 chain writer & verifier
│   │   │   │   └── outbox/                 # Transactional outbox + deadline reminder cancellation
│   │   │   └── seed/
│   │   │       └── trial_seed.py           # Idempotent TED EU trial dataset
│   │   └── tests/
│   │       ├── unit/
│   │       └── api/
│   ├── ai-worker/                          # Python 3.12 Isolated AI Sidecar
│   │   ├── Dockerfile
│   │   ├── pyproject.toml
│   │   ├── app/
│   │   │   ├── main.py
│   │   │   ├── schemas.py                  # Strict Pydantic v2 contracts
│   │   │   ├── parser.py                   # Layout-preserving PDF/table extraction (pymupdf)
│   │   │   ├── rag.py                      # pgvector read-only HS/CPV & clause grounding
│   │   │   ├── translator.py               # EN/FR/AR translation with source preservation
│   │   │   └── guardrails.py               # Verbatim quote + page verification -> NEEDS_REVIEW
│   │   └── tests/
│   ├── mcp-tender-server/                  # Local Read-Only MCP Server
│   │   ├── Dockerfile
│   │   ├── pyproject.toml
│   │   ├── src/mcp_tender_server/
│   │   │   ├── server.py                   # FastMCP read-only server
│   │   │   ├── tools.py                    # list_tenders, get_tender_notice, get_tender_document, etc.
│   │   │   ├── ted_client.py               # TED eForms adapter + deterministic fixture fallback
│   │   │   ├── tariffs.py                  # HS 8413.70 & EU/target tariff schedule lookup
│   │   │   └── fixtures/                   # Real/canonical TED EU v1 & v2 PDFs & notices
│   │   └── tests/
│   └── analytics-duckdb/                   # Phase B ONLY
│       ├── Dockerfile
│       ├── pyproject.toml
│       ├── app/
│       │   ├── engine.py                   # DuckDB ATTACH postgres READ_ONLY
│       │   ├── queries.py
│       │   └── router.py
│       └── tests/
├── tests/                                  # Phase B Full Suite
│   ├── *.check.ts                          # Web unit checks run in CI (tsx)
│   ├── integration/
│   ├── contract/
│   └── e2e/                                # Playwright G1-G7 + theme/i18n specs
└── .github/
    └── workflows/
        └── ci-cd.yml                       # Phase B: CI checks + deploy gated for Future Work
```

---

## 3. Database ERD & Multi-Tenant RLS Specification

### 3.1 Entity-Relationship Diagram

```mermaid
erDiagram
  TENANTS ||--o{ USERS : employs
  TENANTS ||--o{ BUYERS : tracks
  TENANTS ||--o{ TENDERS : owns
  TENANTS ||--o{ SUPPLIERS : registers
  TENANTS ||--o{ LOCAL_PARTNERS : registers
  TENANTS ||--o{ IDEMPOTENCY_KEYS : scopes
  BUYERS ||--o{ TENDERS : issues
  TENDERS ||--o{ TENDER_VERSIONS : tracks
  TENDER_VERSIONS ||--o{ TENDER_DOCUMENTS : archives
  TENDER_VERSIONS ||--o{ TENDER_CLAUSES : contains
  TENDER_VERSIONS ||--o{ BOQ_ITEMS : specifies
  SUPPLIERS ||--o{ SUPPLIER_CERTIFICATES : holds
  BOQ_ITEMS ||--o{ SUPPLIER_EVALUATIONS : evaluates
  SUPPLIERS ||--o{ SUPPLIER_EVALUATIONS : scored_in
  SUPPLIER_EVALUATIONS ||--o{ LANDED_COST_QUOTES : priced_by
  TENDERS ||--o{ PARTNER_EVALUATIONS : assesses
  LOCAL_PARTNERS ||--o{ PARTNER_EVALUATIONS : scored_in
  TENDERS ||--o{ BID_SECTIONS : organizes
  TENDERS ||--o{ BID_ENQUIRIES : tracks
  BID_SECTIONS ||--o{ APPROVAL_RECORDS : records
  TENDERS ||--o{ AUDIT_LOG : logs
  TENDERS ||--o{ OUTBOX_EVENTS : emits

  TENANTS {
    uuid id PK
    string name
    string default_timezone
    string home_country
    timestamp created_at
  }
  USERS {
    uuid id PK
    uuid tenant_id FK
    string full_name
    string email
    string role
  }
  BUYERS {
    uuid id PK
    uuid tenant_id FK
    string canonical_buyer_id
    string legal_name
    string vat_or_siret
    string country_code
  }
  TENDERS {
    uuid id PK
    uuid tenant_id FK
    uuid buyer_id FK
    string external_ref
    string source_portal
    string title
    string buyer_name
    string buyer_country
    string sector_code
    uuid current_version_id
    string status
    bool is_simulated_seed
    string seed_badge
    int version
    timestamp updated_at
  }
  TENDER_VERSIONS {
    uuid id PK
    uuid tenant_id FK
    uuid tender_id FK
    int version_number
    string change_type
    timestamp closing_at_utc
    string buyer_timezone
    bool closing_time_published
    bool timezone_published
    timestamp enquiry_deadline_utc
    int bid_validity_days
    string official_source_url
  }
  TENDER_DOCUMENTS {
    uuid id PK
    uuid tenant_id FK
    uuid tender_version_id FK
    string filename
    string doc_kind
    string sha256_hash
    bool is_restricted
    string storage_uri
  }
  TENDER_CLAUSES {
    uuid id PK
    uuid tenant_id FK
    uuid tender_version_id FK
    string clause_ref
    int page_number
    string category
    text requirement_text
    text verbatim_quote
    string verification_status
    string ai_disclosure
    tsvector search_tsv
  }
  BOQ_ITEMS {
    uuid id PK
    uuid tenant_id FK
    uuid tender_version_id FK
    string item_code
    string description
    numeric quantity
    string unit_of_measure
    string hs_code
    string cpv_code
    string unspsc_code
    string naics_code
    jsonb required_certs_json
    string match_status
  }
  SUPPLIERS {
    uuid id PK
    uuid tenant_id FK
    string legal_name
    string supplier_role
    string origin_country
    string lei_or_reg_number
    string sanctions_screening_status
    timestamp sanctions_checked_at
    string sanctions_source
  }
  SUPPLIER_CERTIFICATES {
    uuid id PK
    uuid tenant_id FK
    uuid supplier_id FK
    string cert_code
    string cert_scope
    date issued_at
    date expires_at
    string verification_status
  }
  SUPPLIER_EVALUATIONS {
    uuid id PK
    uuid tenant_id FK
    uuid boq_item_id FK
    uuid supplier_id FK
    uuid tender_version_id FK
    string compliance_status
    jsonb gap_reasons_json
    int version
  }
  LOCAL_PARTNERS {
    uuid id PK
    uuid tenant_id FK
    string legal_name
    string country
    string lei_or_reg_number
    bool active_registration
    string sanctions_screening_status
    timestamp sanctions_checked_at
    string sanctions_source
    bool has_required_license
    date tax_clearance_expires_at
  }
  PARTNER_EVALUATIONS {
    uuid id PK
    uuid tenant_id FK
    uuid tender_id FK
    uuid partner_id FK
    uuid tender_version_id FK
    bool eligible
    numeric weighted_score
    jsonb covers_json
    jsonb missing_gaps_json
  }
  LANDED_COST_QUOTES {
    uuid id PK
    uuid tenant_id FK
    uuid supplier_evaluation_id FK
    string incoterm
    string currency
    string pricing_basis
    numeric goods_value
    numeric freight_cost
    numeric insurance_cost
    numeric customs_duty
    numeric handling_inland_cost
    numeric total_landed_cost
    int transit_days
    bool duty_exempt
    int version
  }
  BID_SECTIONS {
    uuid id PK
    uuid tenant_id FK
    uuid tender_id FK
    string section_key
    string status
    uuid approved_tender_version_id
    uuid assigned_reviewer_id FK
    jsonb missing_items_json
    int version
  }
  BID_ENQUIRIES {
    uuid id PK
    uuid tenant_id FK
    uuid tender_id FK
    uuid clause_id FK
    text draft_question
    string status
    text official_reply
  }
  APPROVAL_RECORDS {
    uuid id PK
    uuid tenant_id FK
    uuid bid_section_id FK
    uuid tender_version_id FK
    uuid reviewer_id FK
    string decision
    text rationale
    timestamp decided_at
  }
  AUDIT_LOG {
    uuid id PK
    uuid tenant_id FK
    uuid tender_id FK
    uuid actor_id
    string action
    string entity_type
    uuid entity_id
    jsonb payload_json
    string prev_hash
    string record_hash
    timestamp created_at
  }
  OUTBOX_EVENTS {
    uuid id PK
    uuid tenant_id FK
    uuid tender_id FK
    string event_type
    jsonb payload_json
    string status
    timestamp scheduled_for_utc
    timestamp created_at
  }
  IDEMPOTENCY_KEYS {
    uuid id PK
    uuid tenant_id FK
    string idempotency_key
    string endpoint
    string request_hash
    int response_status
    jsonb response_body_json
    timestamp expires_at
  }
```

### 3.2 Mandatory PostgreSQL Controls

1. **Row-Level Security (RLS) on Every Tenant Table:**
   - Runtime connections use non-superuser role `cyrkil_app` (never `postgres`).
   - Every FastAPI request opens a DB transaction and executes:
     ```sql
     SELECT set_config('app.current_tenant_id', :tenant_id, true);
     ```
   - Every tenant table enforces:
     ```sql
     ALTER TABLE <table_name> ENABLE ROW LEVEL SECURITY;
     ALTER TABLE <table_name> FORCE ROW LEVEL SECURITY;
     CREATE POLICY tenant_isolation ON <table_name>
       USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
       WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
     ```
2. **Optimistic Locking (`version`):**
   - `tenders`, `bid_sections`, `supplier_evaluations`, and `landed_cost_quotes` carry `version INTEGER NOT NULL DEFAULT 1`.
   - Every mutation executes `UPDATE ... SET ..., version = version + 1 WHERE id = :id AND version = :expected_version`. Zero affected rows raises `HTTP 409 Conflict` (`OPTIMISTIC_LOCK_CONFLICT`).
3. **Append-Only SHA-256 Audit Log:**
   - A PostgreSQL `BEFORE UPDATE OR DELETE` trigger on `audit_log` raises an exception (`AUDIT_LOG_IMMUTABLE`).
   - `record_hash = sha256(prev_hash || '|' || tenant_id || '|' || actor_id || '|' || action || '|' || entity_type || '|' || entity_id || '|' || canonical_json(payload_json) || '|' || created_at_iso)`.
4. **Transactional Outbox:**
   - `outbox_events` is written in the **same transaction** as state transitions. When an addendum extends or cancels a deadline, `PENDING` deadline reminder events for the superseded version are atomically updated to `CANCELLED`.
5. **Canonical Identifiers, Full-Text Search & Idempotency:**
   - `buyers` normalizes contracting authorities via `(canonical_buyer_id, vat_or_siret, country_code)` and links to `tenders.buyer_id`.
   - `boq_items` stores cross-standard classifications (`hs_code`, `cpv_code`, `unspsc_code`, `naics_code`); `suppliers` and `local_partners` store `lei_or_reg_number` for deterministic entity matching.
   - `tender_clauses.search_tsv` (`TSVECTOR` generated/maintained column with a `GIN` index) powers fast full-text clause search (`GET /api/v1/tenders/search?q=...`).
   - `idempotency_keys` (`(tenant_id, idempotency_key, endpoint)` unique, `request_hash`, `response_status`, `response_body_json`, `expires_at`) enforces safe retries on mutating endpoints via the `Idempotency-Key` header.
6. **Async Pooling & N+1 Prevention:**
   - `services/core-api` uses an `asyncpg` SQLAlchemy 2.0 connection pool (`pool_size`, `max_overflow`, `pool_pre_ping=True`) and `selectinload(...)` on relationship queries (`versions`, `clauses`, `boq_items`, `bid_sections`, `evaluations`) to prevent N+1 query cascades.

---

## 4. Deterministic Core Engines (Zero LLM Decisions)

### 4.1 State Machine, Addendum Cascade & Hard `409 Conflict` Gate
- **Allowed States:** `DRAFT`, `IN_REVIEW`, `APPROVED`, `NEEDS_REAPPROVAL`, `BLOCKED`.
- **Transition Matrix:**
  - `DRAFT` → `IN_REVIEW` | `BLOCKED`
  - `IN_REVIEW` → `APPROVED` | `BLOCKED` | `DRAFT`
  - `APPROVED` → `NEEDS_REAPPROVAL` *(only triggered deterministically by addendum cascade)* | `BLOCKED`
  - `NEEDS_REAPPROVAL` → `IN_REVIEW` | `BLOCKED`
  - `BLOCKED` → `DRAFT` | `IN_REVIEW`
- **Addendum v2 Cascade Algorithm (Single Atomic Transaction):**
  1. Ingest `tender_version` v2 under the **same `tender.id`** (`tender_count` stays `1`).
  2. Diff v1 vs. v2 structured clauses and BOQ certificate requirements.
  3. Re-evaluate every `supplier_evaluation` against v2 requirements: if a required certificate is missing or expires before `closing_at_utc + bid_validity_days`, set `compliance_status = 'NON_COMPLIANT'` and record exact `gap_reasons_json`.
  4. Transition all affected `bid_sections` (`TECHNICAL_OFFER`, `SUPPLIER_SELECTION`, `FINANCIAL_OFFER`) from `APPROVED` → `NEEDS_REAPPROVAL`, bind `assigned_reviewer_id` to the named owner, increment `version`, and cancel stale deadline reminders in `outbox_events`.
  5. Append `ADDENDUM_IMPACT_PROPAGATED` to `audit_log`.
- **Role-Gated Approvals & Export (DB-Backed):**
  - `core-api` reads the actor's role from the `users` table (`(tenant_id, actor_id)`), never from HTTP headers (`403 ROLE_NOT_PERMITTED` on denial).
  - `TECHNICAL_OFFER` and `SUPPLIER_SELECTION` require `TECHNICAL_BID_LEAD` (or `AUTHORIZED_SIGNATORY`); `FINANCIAL_OFFER` requires `COMMERCIAL_LEAD` (or `AUTHORIZED_SIGNATORY`); `ADMINISTRATIVE_FILE`, unlisted sections, and final non-preview export (`draft_preview = false`) require `AUTHORIZED_SIGNATORY`.
  - Approving a section with `clear_missing_items = true` snapshots `missing_items_json` and records `acknowledged_missing_items`, `acknowledged_by`, and `acknowledged_at` in `audit_log` (`BID_SECTION_APPROVED`).
- **Hard Export & Final Approval Gate (`HTTP 409 Conflict`):**
  - `POST /api/v1/tenders/{id}/bids/export` checks:
    1. Every `bid_section.status == 'APPROVED'`.
    2. Every `bid_section.approved_tender_version_id == tender.current_version_id`.
    3. Selected `supplier_evaluation.compliance_status == 'COMPLIANT'`.
    4. Zero blocking `missing_items_json` entries remain unresolved.
  - Any failure returns **`HTTP 409 Conflict`**:
    ```json
    {
      "code": "STALE_VERSION_APPROVAL_BLOCKED",
      "message": "Bid export blocked: one or more sections require re-approval for tender version 2.",
      "current_tender_version": 2,
      "blocking_sections": [
        {
          "section_key": "TECHNICAL_OFFER",
          "status": "NEEDS_REAPPROVAL",
          "approved_tender_version": 1,
          "assigned_reviewer": "Ahmed Mansour"
        }
      ]
    }
    ```

### 4.2 Timezone-Safe Deadline Service
- Stores `closing_at_utc` (`TIMESTAMPTZ`), `buyer_timezone` (IANA string, e.g. `Europe/Paris`), `closing_time_published` (`bool`), `timezone_published` (`bool`), and `enquiry_deadline_utc`.
- **No Guessing Rule:** If `closing_time_published` or `timezone_published` is `false`, the service returns `deadline_warning: "Closing time or timezone not published — system does not assume a time"` and never defaults to `23:59` or `UTC`.
- Converts timestamps deterministically using Python `zoneinfo.ZoneInfo` into both `buyer_local_iso` and `user_local_iso`.

### 4.3 Deterministic Local Partner / Consortium Scoring Engine
- **Stage 1 — Hard Eligibility Filter:** Checks `active_registration == True`, `sanctions_screening_status == 'CLEAR'` (EU/UN/OFAC/World Bank; defaults to `NEEDS_REVIEW` until screened), `has_required_license == True`, and `tax_clearance_expires_at >= closing_date + bid_validity_days`. Failure sets `eligible = False`, `weighted_score = None`, and populates `disqualification_reasons`.
- **Stage 2 — Weighted `Decimal` Score (`0.00` to `100.00`, `ROUND_HALF_UP`):**
  $$\text{score} = 0.35 \times \text{sector\_execution} + 0.25 \times \text{delivery\_reliability} + 0.20 \times \text{financial\_capacity} + 0.20 \times \text{compliance\_maturity}$$
- Always emits `covers[]`, `missing_gaps[]`, and the governance notice: `"Proposal does not alone establish tender eligibility — requires human verification"`.

### 4.4 Deterministic Full Landed Cost Calculator
- Uses `decimal.Decimal` with `ROUND_HALF_UP` and PostgreSQL `NUMERIC(18,4)`.
- Normalizes supplier quotes across `EXW`, `FOB`, `CIF`, `CIP`, `DAP`, `DDP` to the tender delivery point:
  $$\text{total\_landed\_cost} = \text{goods\_value} + \text{export\_freight} + \text{marine\_insurance} + \text{customs\_duty} + \text{port\_handling} + \text{inland\_transport} + \text{bank\_guarantee\_fee}$$
- When `duty_exempt == True`, `customs_duty = Decimal("0.0000")`.
- Tags every quote explicitly as `INITIAL_ESTIMATE` or `CONFIRMED_QUOTE`.
- Multi-factor ranking penalizes `NON_COMPLIANT` suppliers so a cheaper non-compliant factory cannot outrank a compliant supplier.

---

## 5. AI Sidecar Worker & Read-Only MCP Server Contracts

### 5.1 AI Sidecar Worker (`services/ai-worker`)
- **Internal Endpoints:**
  - `POST /internal/parse-document` — Extracts page-indexed text & BOQ tables using `pymupdf`.
  - `POST /internal/extract-clauses` — Extracts eligibility/technical/deadline clauses into strict Pydantic v2 models.
  - `POST /internal/match-hs-code` — RAG lookup against `hs_tariff_catalog` (`pgvector`) + MCP tariff tool.
  - `POST /internal/translate` — Translates notices/clauses (`EN`/`FR`/`AR`) preserving clause numbers.
- **Strict Citation Guardrail (`guardrails.py`):**
  - Every extracted item MUST include `(document_version_id, page_number, clause_ref, verbatim_quote)`.
  - Guardrail normalizes whitespace and verifies `verbatim_quote` exists in the parsed text of `page_number`.
  - If verification fails, citation is missing, or confidence `< 0.80`, the field is coerced to `verification_status = "NEEDS_REVIEW"`.
  - Every response includes `ai_disclosure: "AI SYSTEM — NOT A HUMAN"`.
  - **Offline Fixture (`AI_PROVIDER=offline_fixture`):** HS/CPV matching returns `verification_status = "NEEDS_REVIEW"` (`confidence = 0.0`) and translation returns `translation_status = "NOT_TRANSLATED_OFFLINE_FIXTURE"` with un-translated normalized text.

### 5.2 Local Read-Only MCP Server (`services/mcp-tender-server`)
Exposed tools (strictly read-only):
- `list_tenders(source, country, sector)`
- `get_tender_notice(external_ref, version)`
- `get_tender_document(document_ref)`
- `get_addendum_notice(external_ref, version)`
- `lookup_hs_tariff(hs_code, origin_country, dest_country)`
- `get_source_coverage()` — includes **TED (EU)**, **BOAMP (France)**, **UNGM**, **SAM.gov**, **World Bank**, and **Etimad**
- `search_ted_live(query, limit=5)` — live read-only POST lookup against `https://api.ted.europa.eu/v3/notices/search`
- `screen_sanctions_entity(entity_name, country=None)` — simulated local trial registry check (`sanctions_source = "SIMULATED_TRIAL_REGISTRY"`, always returns `NEEDS_REVIEW`, never `CLEAR` and never claims live EU/UN/OFAC/WB feeds)

`mcp-tender-server` is a standalone read-only MCP connector for external agents (stdio / HTTP `/mcp`) and is not called at runtime by `core-api` or `apps/web`.

**SSRF & Scraping Guardrails:**
- **Zero Unauthorized Scraping:** Only official APIs (TED API v3, BOAMP), OCDS feeds, or user-supplied BYOT documents are permitted.
- **SSRF Host Allowlist:** Outbound HTTP calls in `mcp-tender-server` validate resolved IPs and hostnames against an explicit HTTPS allowlist (e.g. `api.ted.europa.eu`, `ted.europa.eu`, `boamp-datadila.opendatasoft.com`, `data.worldbank.org`). Private, loopback, and link-local ranges (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`) and non-HTTPS schemes are unconditionally blocked.

Registered identically in `../.agents/mcp_config.json`, `../.mcp.json`, and `.mcp.json` during Session 2.

---

## 6. REST API Contracts (`core-api` & Next.js BFF)

All browser requests hit `/api/bff/*` on Next.js (never `core-api`, `ai-worker`, or `mcp-tender-server` directly). The BFF takes the actor only from the signed per-user session, or the admin Basic header (no SSO), and forwards `X-Tenant-ID`, `X-Actor-ID`, and `X-Request-ID` to `core-api` `/api/v1/*`; authorization roles are always read from PostgreSQL `users.role`, never from HTTP headers.

**Cross-Cutting HTTP & Resilience Controls:**
- **Structured Logging & Correlation:** Every request propagates or generates `X-Request-ID` and emits structured JSON logs (`timestamp`, `level`, `request_id`, `tenant_id`, `method`, `path`, `status`, `latency_ms`).
- **CORS & Rate-Limit Scaffolding:** Configured via `ALLOWED_CORS_ORIGINS` (strictly locked to the Next.js origin) and `RATE_LIMIT_RPM` per-tenant/IP sliding-window middleware.
- **Idempotency:** Mutating endpoints (`POST /api/v1/tenders/import`, `POST /api/v1/tenders/{id}/suppliers`, `addenda/ingest`, `transition`, `bids/export`) require `Idempotency-Key` backed by `idempotency_keys`; matching `request_hash` replays the stored response, while mismatched payloads return `HTTP 422` / `409`.
- **Live Portal Search & Trusted Import (`/api/bff/tenders/import-live`):** Searches 4 official portals (`TED_EU`, `BOAMP_FR`, `WORLD_BANK`, `SAM_GOV`; `SAM_GOV` requires `SAM_GOV_API_KEY`, otherwise it reports `SAM_GOV_API_KEY not configured` and shows as unavailable). On import, the BFF accepts `{portal, external_ref}` and re-fetches the notice server-side from the official portal (`422 NOTICE_NOT_FOUND_AT_SOURCE` if missing, `502 SOURCE_UNAVAILABLE` if unreachable) before calling `POST /api/v1/tenders/import`.
- **Resilience Primitives:** Outbound calls to `ai-worker` enforce strict `HTTP_TIMEOUT_SECONDS`, bounded retries with exponential backoff + full jitter, and a circuit breaker (`CB_FAILURE_THRESHOLD`, `CB_RECOVERY_SECONDS`). `outbox_events` rows are recorded transactionally and delivered at-least-once by a scheduled dispatcher (`POST /api/v1/internal/outbox/dispatch`, backoff+jitter, `FAILED` after 5 attempts) when a webhook is configured.

| Endpoint | Method | Purpose & Key Contract Behavior |
| --- | --- | --- |
| `/healthz` | `GET` | Liveness probe (process up, zero DB dependency). |
| `/readyz` | `GET` | Readiness probe (verifies `asyncpg` pool + `cyrkil_app` RLS query). |
| `/metrics` | `GET` | *(Phase B)* Prometheus metrics endpoint. |
| `/api/v1/tenders` | `GET` | List unified canonical tenders for current tenant (filterable by sector/country/status). |
| `/api/v1/tenders/search?q=...` | `GET` | Full-text search across `tender_clauses.search_tsv` (GIN) and tender titles/refs. |
| `/api/v1/tenders/import` | `POST` | Import a server-verified live portal notice (`Idempotency-Key` required); emits `audit_log` + `outbox_events`. |
| `/api/v1/tenders/{id}/suppliers` | `POST` | Qualify and add a supplier evaluation to the active version (`Idempotency-Key` required). |
| `/api/v1/tenders/{id}` | `GET` | Unified tender record with active version, dual-timezone deadlines, and source coverage. |
| `/api/v1/tenders/{id}/versions` | `GET` | Version history (`v1`, `v2`, ...) with SHA-256 hashes and publication timestamps. |
| `/api/v1/tenders/{id}/addenda/ingest` | `POST` | Ingest official addendum v2 under **same** `tender.id`; triggers deterministic invalidation cascade. |
| `/api/v1/tenders/{id}/diff` | `GET` | Query `?from=1&to=2`; returns clause-level diff, affected BOQ items, invalidated suppliers, and `NEEDS_REAPPROVAL` sections. |
| `/api/v1/tenders/{id}/clauses` | `GET` | Grounded clauses with `(version, page, clause_ref, verbatim_quote, verification_status, ai_disclosure)`. |
| `/api/v1/tenders/{id}/bid-readiness` | `GET` | Bid / No-Bid card aggregating Own-Company + Supplier + Financial + Deadline readiness. |
| `/api/v1/tenders/{id}/suppliers/compare` | `GET` | Side-by-side supplier comparison (role, cert validity, sanctions, landed cost, compliance status). |
| `/api/v1/tenders/{id}/landed-cost/calculate` | `POST` | Deterministic `Decimal` landed-cost normalization (`INITIAL_ESTIMATE` vs `CONFIRMED_QUOTE`). |
| `/api/v1/tenders/{id}/partners/score` | `GET` | Deterministic local partner hard-filter + weighted `Decimal` ranking. |
| `/api/v1/tenders/{id}/bid-sections` | `GET` | Bid sections with `status`, `version`, `approved_tender_version_id`, `assigned_reviewer`, `missing_items`. |
| `/api/v1/tenders/{id}/bid-sections/{section_id}/transition` | `POST` | Requires `expected_version` (optimistic lock) and `target_status`; records `approval_records` + `audit_log`. |
| `/api/v1/tenders/{id}/enquiries` | `POST` | Creates draft official enquiry linked to `(clause_id, page_number)`; never auto-sends. |
| `/api/v1/tenders/{id}/bids/export` | `POST` | **Hard Gate:** Returns `HTTP 409 Conflict` if any section is not `APPROVED` on `current_version_id` or docs are missing. |
| `/api/v1/tenders/{id}/audit-log` | `GET` | Ordered append-only audit events for the tender. |
| `/api/v1/tenders/{id}/audit-log/verify` | `GET` | Recomputes SHA-256 hash chain; returns `{ "valid": true, "event_count": N }`. |
| `/api/v1/tenders/{id}/alerts` | `GET` | Outbox alerts (`PENDING`, `DELIVERED`, `FAILED`, `CANCELLED`) showing superseded reminders cancelled on addendum. |
| `analytics-duckdb` `/analytics/demand` · `/analytics/awards` | `GET` | *(Phase B — served by `analytics-duckdb`, not `core-api`)* Reached via BFF `/api/bff/analytics/{demand,awards}` → `ANALYTICS_URL`. Separates requested vs. proven-awarded quantities with scope/period disclaimer; award reasons are official-or-`"Award reasons not published"`, with analytical inference flagged `is_official = false`. |

---

## 7. Phase A Trial Seed Dataset (TED EU — Sewage Pumping Units)

- **Tenant:** `CYRKIL Demo Bidder SAS` (plus secondary isolation-test tenant `Acme Rival SARL` to verify RLS).
- **Named Users:** `ahmed` Ahmed Mansour (*Technical Bid Lead*), `karim` Karim Benali (*Commercial Lead*), `admin` Admin Signatory (*Authorized Signatory*).
- **Official Tender v1 (`TED-2026-418920` — `SIMULATED TRIAL SEED`):** *Supply of 45 Municipal Submersible / Dry-Pit Sewage Pumping Units, 75 kW separately testable motor assemblies (Lot 1)*, Buyer: *Régie des Eaux Métropolitaine (Lyon, France)*, Buyer TZ: `Europe/Paris`, CPV `42122220-8` (*Sewage pumps*), HS `8413.70`, `bid_validity_days = 120`, initial certs required: `ISO 9001:2015` + `CE Machinery Directive`. Explicitly badged `is_simulated_seed = True` / `seed_badge = "SIMULATED TRIAL SEED"`.
- **Official Addendum v2 (`TED-2026-418920-COR1`):** Adds mandatory **IEC 60034-30-1 IE4 Super-Premium Efficiency Motor Certificate** (EU Ecodesign Regulation 2019/1781 compliant for separately testable 75–200 kW motor assemblies) valid through the 120-day bid validity window, and extends the closing deadline by `+14 days`.
- **2 Compared Suppliers:**
  1. **`HydroForge Manufacturing GmbH` (Germany, `FACTORY`):** Lower EXW cost, valid `ISO 9001`, holds only `IE3` certificate (no `IE4` cert) → **Compliant on v1, automatically invalidated (`NON_COMPLIANT`) on v2**.
  2. **`AquaCore Pumps S.p.A.` (Italy, `FACTORY`):** Higher landed cost, holds valid `ISO 9001`, `CE`, and `IEC 60034-30-1 IE4` valid for 18 months → **Compliant on both v1 and v2**.
- **3 Local Partner Candidates:**
  1. **`Atlas Hydro-Maintenance SAS` (France):** Eligible, high track record (`88.50/100`).
  2. **`EuroGrid Field Services SARL` (France):** Eligible, mid track record (`76.25/100`).
  3. **`Delta Industrial Trading Ltd` (Non-EU):** Missing local electrical/water installation license + expired tax clearance → **Hard-filtered `eligible = false`**.

---

## 8. Exact Task Breakdown for Sessions 2–5

### Session 2 — Phase A: Foundation, Infrastructure, DB/RLS, MCP Server & Seed Data

| Task | Agent & Skills | INPUT → OUTPUT → VERIFY |
| --- | --- | --- |
| **S2.1** Docker Compose & Postgres Init | `devops-engineer` (`deployment-procedures`) | **IN:** `docs/ARCHITECTURE.md` → **OUT:** `docker-compose.yml`, `.env.example`, `infra/postgres/init.sql` (`pgvector`, `cyrkil_app`, `cyrkil_readonly`) → **VERIFY:** `docker compose config` passes; Postgres starts healthy. |
| **S2.2** Alembic Schema, RLS & Audit Triggers | `database-architect` (`database-design`) | **IN:** ERD in Section 3 → **OUT:** `services/core-api/alembic/versions/0001..0007.py` (all tables, `FORCE ROW LEVEL SECURITY`, `audit_log` immutability trigger, `pgvector` index, `idempotency_keys`, `market_award_records`) → **VERIFY:** `alembic upgrade head` succeeds; `psql` as `cyrkil_app` confirms 0 cross-tenant rows visible. |
| **S2.3** Read-Only `mcp-tender-server` | `backend-specialist` (`mcp-builder`) | **IN:** TED v1/v2 fixtures, TED API v3, BOAMP/coverage & HS `8413.70` tariff data → **OUT:** `services/mcp-tender-server` exposing 8 read-only tools → **VERIFY:** MCP unit tests pass; no write tools exist. |
| **S2.4** Dual-Agent MCP Config Sync | `devops-engineer` | **IN:** `mcp-tender-server` command → **OUT:** Identical `../.agents/mcp_config.json`, `../.mcp.json`, & `.mcp.json` → **VERIFY:** `Compare-Object` returns empty (strict parity). |
| **S2.5** Idempotent Trial Seed Script | `backend-specialist` (`python-patterns`) | **IN:** Section 7 dataset → **OUT:** `services/core-api/app/seed/trial_seed.py` → **VERIFY:** Running seed twice produces `tender_count=1`, `suppliers=2`, `partners=3` without duplicates. |
| **S2.6** Session 2 Verification Gate | `test-engineer` (`verify-changes`) | **IN:** Phase A infra → **OUT:** Green DB + MCP + seed smoke run → **VERIFY:** `pytest` on seed & RLS isolation passes. |

### Session 3 — Phase A: Deterministic Core Engines & AI Sidecar Worker

| Task | Agent & Skills | INPUT → OUTPUT → VERIFY |
| --- | --- | --- |
| **S3.1** State Machine, Optimistic Lock & `409` Export Gate | `backend-specialist` (`python-patterns`, `api-patterns`) | **IN:** Section 4.1 rules → **OUT:** `compliance` & `tenders` modules + addendum v2 cascade + `POST /bids/export` gate → **VERIFY:** Exporting stale v1 returns `HTTP 409 Conflict` (`STALE_VERSION_APPROVAL_BLOCKED`); concurrent stale `expected_version` returns `409`. |
| **S3.2** Timezone-Safe Deadlines & Outbox Cancellation | `backend-specialist` | **IN:** Section 4.2 rules → **OUT:** `ZoneInfo` deadline service + `outbox_events` cancellation on addendum → **VERIFY:** Unpublished time/TZ returns explicit warning (never guesses `23:59`); v1 reminder transitions to `CANCELLED`. |
| **S3.3** Partner Scoring & `Decimal` Landed Cost | `backend-specialist` | **IN:** Sections 4.3–4.4 → **OUT:** `partners` & `costing` modules using `decimal.Decimal` (`ROUND_HALF_UP`) → **VERIFY:** `Delta Industrial` hard-filtered ineligible; `Atlas` > `EuroGrid`; zero `float` in cost math. |
| **S3.4** SHA-256 Audit Chain Writer & Verifier | `security-auditor` (`clean-code`) | **IN:** Section 3.2 → **OUT:** `audit` module + `/audit-log/verify` → **VERIFY:** Chain verifies `valid=true`; tampering test triggers DB trigger error. |
| **S3.5** `services/ai-worker` & Citation Guardrail | `backend-specialist` (`python-patterns`) | **IN:** Section 5.1 → **OUT:** PDF parser, RAG HS/clause extractor, translator, `guardrails.py` (`NEEDS_REVIEW` fallback + `AI SYSTEM — NOT A HUMAN`) → **VERIFY:** Uncited/hallucinated quote is coerced to `NEEDS_REVIEW` in unit tests. |
| **S3.6** Phase A Backend Test Suite | `test-engineer` (`testing-patterns`) | **IN:** `services/core-api` & `services/ai-worker` → **OUT:** Unit + API integration tests → **VERIFY:** 100% pass for RLS, `409` lock, `Decimal` math, TZ rules, and citation guardrails. |

### Session 4 — Phase A: CYRKIL-Branded Next.js 16 Dashboard & BFF

| Task | Agent & Skills | INPUT → OUTPUT → VERIFY |
| --- | --- | --- |
| **S4.1** Design System, Fonts, Theme Toggle & `EN`/`FR` | `frontend-specialist` (`frontend-design`, `tailwind-patterns`) | **IN:** `design/DESIGN_SYSTEM.md` → **OUT:** `globals.css`, `layout.tsx`, `HeaderBar.tsx` (`#080c14` dark default, `◐` `#f3f5fa` light toggle, `EN`/`FR`, `INGEST → RETRIEVE → ACT → AUDIT` stepper, `cyrkil-mark.png`) → **VERIFY:** Visual & token parity check against `DESIGN_SYSTEM.md`. |
| **S4.2** Next.js BFF Route Handlers | `frontend-specialist` (`nextjs-react-expert`) | **IN:** Section 6 API contracts → **OUT:** `src/app/api/bff/**` + `auth-context.ts` injecting `X-Tenant-ID`, `X-Actor-ID`, `X-Actor-Role` → **VERIFY:** BFF forwards headers & preserves `409` payloads cleanly. |
| **S4.3** Tender Readiness, Clauses & Bid/No-Bid Card | `frontend-specialist` | **IN:** `/tenders/{id}` & `/bid-readiness` → **OUT:** `BidNoBidCard.tsx`, grounded clause citations, `AiDisclosureBadge.tsx` (`AI SYSTEM — NOT A HUMAN`), dual-TZ deadlines → **VERIFY:** Missing time/TZ warning renders cleanly; every clause shows page/quote. |
| **S4.4** Supplier Comparison, Landed Cost & Partner Views | `frontend-specialist` | **IN:** `/suppliers/compare`, `/landed-cost/calculate`, `/partners/score` → **OUT:** `SupplierComparisonTable.tsx` (`Estimate` vs `Confirmed Quote`) & `PartnerScoringPanel.tsx` → **VERIFY:** `HydroForge` vs `AquaCore` and 3 partners render with exact `Decimal` figures. |
| **S4.5** Addendum Diff, Re-Approval Lock & Evidence Vault UX | `frontend-specialist` | **IN:** `/diff`, `/bid-sections`, `/bids/export`, `/enquiries`, `/audit-log` → **OUT:** `AddendumDiffViewer.tsx`, `DraftBidChecklist.tsx`, `EvidenceVaultDrawer.tsx` (Evidence Vault) → **VERIFY:** Export button displays blocked `409` banner with named reviewer until v2 re-approval is recorded. |
| **S4.6** Phase A Full-Stack Smoke Gate | `test-engineer` (`verify-changes`) | **IN:** Full Phase A `docker compose up` → **OUT:** All 5 containers healthy + Phase A tests green → **VERIFY:** Gate required before starting Phase B. |

### Session 5 — Phase B: DuckDB Analytics, Observability, Full QA & Gated CI/CD *(Only After Phase A Passes)*

| Task | Agent & Skills | INPUT → OUTPUT → VERIFY |
| --- | --- | --- |
| **S5.1** `services/analytics-duckdb` Module | `backend-specialist` | **IN:** Phase A Postgres (`cyrkil_readonly`) → **OUT:** DuckDB `READ_ONLY` Postgres attach + `/api/v1/analytics/demand-vs-awarded` + UI tab with scope/period disclaimer → **VERIFY:** Requested vs. awarded quantities never conflated. |
| **S5.2** Prometheus + Grafana Observability | `devops-engineer` | **IN:** `core-api` & `ai-worker` `/metrics` → **OUT:** `docker-compose.observability.yml`, `prometheus.yml`, `cyrkil-tenders.json` dashboard → **VERIFY:** Prometheus targets `UP`; Grafana loads dashboard. |
| **S5.3** Integration & OpenAPI Contract Tests | `test-engineer` (`testing-patterns`) | **IN:** `core-api` OpenAPI schema + BFF → **OUT:** `tests/integration/` & `tests/contract/` → **VERIFY:** All contract schemas & RLS/409 invariants pass. |
| **S5.4** Playwright E2E Suite (Gates G1–G7) | `test-engineer` (`webapp-testing`) | **IN:** Running Phase A+B stack → **OUT:** `tests/e2e/` proving G1–G7 (v1 ingest → approve → v2 addendum → `409` block → named re-approval → export + dark/light toggle) → **VERIFY:** Playwright passes headless against Chrome. |
| **S5.5** GitHub Actions CI/CD (Deploy Gated) | `devops-engineer` | **IN:** Test suites + Dockerfiles → **OUT:** `.github/workflows/ci-cd.yml` (Lint → Unit → `tests/*.check.ts` → Integration → Contract → E2E → Build → `deploy` job with `if: false` / manual Future Work gate) → **VERIFY:** Workflow YAML lints cleanly. |
| **S5.6** Phase X Final Workspace Verification | `project-planner` | **IN:** Completed repo → **OUT:** `validate_kit.py`, `checklist.py`, `verify_all.py` reports → **VERIFY:** Zero critical errors; ready for stakeholder demo. |
