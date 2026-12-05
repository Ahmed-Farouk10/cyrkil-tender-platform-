# CYRKIL Global Tenders

[![ci-cd](https://github.com/Ahmed-Farouk10/cyrkil-tender-platform-/actions/workflows/ci-cd.yml/badge.svg?branch=main)](https://github.com/Ahmed-Farouk10/cyrkil-tender-platform-/actions/workflows/ci-cd.yml)

**Find → Decide → Prepare → Sign.** CYRKIL helps a bid manager find public tenders worldwide, decide whether to bid, and prepare a compliant, evidence-backed bid file. Every number on screen traces back to an official source or a document quote, and every decision is made by people and deterministic code. AI makes none of them.

- **Live platform:** https://cyrkil-tender-platform.vercel.app (sign-in details are provided separately)
- **Handoff report and user guide:** available on request (LaTeX/PDF)

---

## What it does

| Stage | Capability |
| --- | --- |
| **Find** | Parallel live search across 10 official portals: TED, BOAMP, SAM.gov, UK Contracts Finder, World Bank, Prozorro, SECOP II, DNCP, CanadaBuys and IDB. Search by keyword, country, sector or buyer, with numbered pages per portal and award/expired notices filtered out. A world coverage map. |
| **Import & monitor** | One record per tender. A scheduled refresh turns corrigenda into versions with a diff and records cancellations and awards, with no duplicate records. |
| **Read documents** | PDF (text or scanned), DOCX, TXT, PNG and JPG, up to 50 MB through signed direct-to-storage upload. Scans are read by OCR and marked for review. Items, technical figures and clauses are extracted with page and verbatim quote. |
| **Ask the documents** | Hybrid retrieval. Every claim is backed by a verified quote; otherwise the answer is "I don't know". |
| **Companies & suppliers** | A company dossier with provenance on every fact (GLEIF register, uploads, CYRKIL data). Supplier qualification with 90/60/30-day expiry alerts. Daily screening against the official OFAC, UN and EU sanctions lists, with a person deciding every match. |
| **Supply & cost** | Supply options with route legs and a route map. Landed cost by Incoterm (EXW–DDP), with duty on customs value. Ranking by cost, arrival, customs treatment and distance. |
| **Bid file** | RFQs and single-basis quote comparison. Checks for guarantees, signatures, file formats and order. Drafts per envelope, never inventing a price, reference or signature. The platform never submits. |
| **Sign-off** | Separation of duties. An addendum resets approvals, and `409` blocks export of stale versions. |
| **Executive brief** | A rule-built SWOT and compliance matrix with a citation on every point. The PDF (Typst) is stamped DRAFT until the signatory approves; the approved copy goes to the Evidence Vault. |
| **Intelligence** | Demand and award analytics, competitor share per currency, World Bank early signals with human review, an OCDS export, a relationship network and Slack/Teams routing rules. |

## Design principles

| Principle | How it is enforced |
| --- | --- |
| **No model makes a decision** | Eligibility, scoring, landed cost, state transitions and export gating are plain Python/SQL in `core-api`. AI output is a cited suggestion and stays `NEEDS_REVIEW` until a person confirms it. |
| **Verified, not trusted** | Each answer claim must quote a retrieved passage verbatim, and its numbers, codes and names must appear in that quote. Document text is fenced as data against prompt injection. |
| **Identity from the session only** | The actor comes from the signed session, sessions can be revoked per user, a submitter cannot approve their own section, and only the authorised signatory exports. |
| **Tenants cannot see each other** | `FORCE ROW LEVEL SECURITY` on every tenant table, with the non-superuser role `cyrkil_app` and a transaction-scoped tenant id. |
| **Tamper-evident history** | A SHA-256 hash-chained `audit_log`. Appends are serialised per chain (advisory lock plus a unique link), the log is append-only, and its tip is anchored externally every day. |
| **Money is exact** | `decimal.Decimal` with `ROUND_HALF_UP` and `NUMERIC(18,4)`. |
| **Only official sources** | Documented portal APIs and uploaded documents; no scraping. |

## Architecture

```mermaid
flowchart LR
  Browser["Browser<br/>(EN/FR, light/dark)"] --> BFF["apps/web<br/>Next.js 16 BFF"]
  BFF -->|"session actor · tenant · service secret"| Core["core-api<br/>FastAPI modular monolith"]
  BFF -->|"read-only"| OLAP["analytics-duckdb"]
  BFF --> AI["ai-worker<br/>Cloudflare → Groq → Gemini"]
  Core --> AI
  Core --> PG[("PostgreSQL 16 + pgvector<br/>RLS · audit_log · outbox")]
  Core --> R2[("Cloudflare R2<br/>documents · approved PDFs")]
  Browser -->|"signed PUT"| R2
  MCP["mcp-tender-server<br/>read-only MCP"]
  OLAP --> PG
```

The browser only talks to `/api/bff/*` (plus signed uploads straight to storage). Internal services are reachable only through private service bindings.

| Path | Service |
| --- | --- |
| `apps/web` | Next.js 16 UI and BFF, live portal adapters, maps and network (d3) |
| `services/core-api` | System of record: lifecycle, governance, costing, documents and OCR, sanctions, executive brief, Typst reports |
| `services/ai-worker` | AI sidecar: extraction, classification, translation, embeddings, provider fallback |
| `services/mcp-tender-server` | Read-only MCP tools for external agents |
| `services/analytics-duckdb` | Read-only demand and award analytics |
| `infra/` | Postgres init, gateway, Prometheus, Grafana |

Full design: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · decisions: [`docs/DECISIONS.md`](docs/DECISIONS.md) · AI boundary: [`docs/AI_BOUNDARY.md`](docs/AI_BOUNDARY.md) · operations: [`docs/RUNBOOK.md`](docs/RUNBOOK.md).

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

Open <http://127.0.0.1:3000>. The simulated trial tender (`TED-2026-418920`, badged `SIMULATED TRIAL SEED`) shows the governance core:
1. Approve the v1 sections.
2. Ingest Addendum v2.
3. The supplier is disqualified, and export is blocked with `409`.
4. Re-approve.
5. Export, then verify the audit chain.

For live work, use **Search** to import an official tender and follow the user guide.

## Testing

| Level | Location | What it proves |
| --- | --- | --- |
| Unit + service integration | `services/*/tests` | Rules, costing, guardrails, OCR, sanctions parsing, SWOT rules, report rendering |
| Integration | `tests/integration` + `services/core-api/tests/integration` | RLS on every tenant table, concurrent audit appends, the addendum race, evidence clearance |
| Contract | `tests/contract` | OpenAPI snapshot, the `409` schema, AI citation contracts |
| AI regression | `tests/ai_eval` | Document Q&A replayed from recordings, with no model calls in CI |
| End to end | `tests/e2e` (Playwright) | Lifecycle, roles, items, maps and network, search, auth; zero console errors, zero 5xx |

```powershell
cd services/core-api; uv run --extra dev python -m pytest -q; cd ../..
cd apps/web; npx tsc --noEmit; npm run build; cd ../..
```

## CI/CD

[`.github/workflows/ci-cd.yml`](.github/workflows/ci-cd.yml) runs on every pull request, and a change merges only when every check on its latest commit passes:
- ruff;
- pytest for all four Python services against `pgvector/pgvector:pg16`;
- `tsc`, `next build` and `tests/*.check.ts`;
- the full-stack integration, contract and Playwright suites;
- security: gitleaks, `npm audit`, `pip-audit`, a Trivy filesystem scan and an OWASP ZAP baseline.

## Deployment

Vercel multi-service deployment ([`vercel.json`](vercel.json)): `web` is public, while `core-api`, `ai-worker` and `analytics-duckdb` are private behind service bindings. The data lives in Neon PostgreSQL (EU) and documents in Cloudflare R2. Database migrations (`0001`–`0035`) run before every production deploy. Scheduled jobs handle outbox delivery, tender refresh and the daily sanctions-list refresh.

## Known limits

- OCR reads up to 20 pages per run; text PDFs give better answers than scans.
- Ask the documents answers factual questions only; summaries are refused by design.
- HS codes are checked for format only (the 6-digit list is not yet shipped).
- No SSO or password reset yet.

## Repository conventions

- [`AGENTS.md`](AGENTS.md) holds the architecture rules, for people and coding agents alike.
- UI work follows [`design/DESIGN_SYSTEM.md`](design/DESIGN_SYSTEM.md) and uses only the `components/ui` primitives.
- Migrations live in `services/core-api/alembic/versions` and always run as the admin role.
