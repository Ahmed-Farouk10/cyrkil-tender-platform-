# CYRKIL Tenders — Concept Review, Architecture Roadmap & Proof-of-Concept Brief

> **Module:** CYRKIL Intelligence · Global Tenders (aligned with CYRKIL Intelligence Platform: *Connect → Reason → Audit*)  
> **Governance Posture:** Human in the loop (*"Commitments need human approval"*) · Governance by design (*EU AI Act · GDPR*) · Explicit AI disclosure (`AI SYSTEM — NOT A HUMAN`)  
> **Design System Reference:** [`design/DESIGN_SYSTEM.md`](../design/DESIGN_SYSTEM.md)  
> **Status:** Concept Review & POC Trial Specification

---

## 1. Executive Review of the Concept

### What Makes This Concept Unusually Strong
Most tender platforms stop at keyword alerts and scraped notice links. This concept targets the real bottleneck of international bidding — **bid compliance, supply-chain feasibility, and change control**:

- **Unified Canonical Tender Record:** Consolidating amendments, extensions, cancellations, and awards into a single record eliminates the duplicate-notice chaos found in standard aggregators.
- **Evidence-First Integrity:** Separating *requested vs. awarded* quantities, *initial estimates vs. confirmed quotes*, *published award reasons vs. analytical inference*, and refusing to fabricate documents or treat lookalike products as compliant aligns directly with enterprise auditability and CYRKIL's *Governance by Design* identity.
- **Addendum Impact Propagation & Re-Approval Lock:** Linking official addenda directly to affected items, suppliers, prices, and named human reviewers — and blocking approval of stale parts — is the single highest-value feature in international procurement, where one missed corrigendum disqualifies an entire bid.

### What the Concept Is Missing (9 Real-World Gaps)

| # | Missing Area | Why It Matters in Real International Bidding | Recommended Addition |
| --- | --- | --- | --- |
| 1 | **Sanctions, Debarment & Export-Control Screening** | UNGM, World Bank, MDBs, TED, and SAM.gov automatically disqualify bids linked to debarred factories, sanctioned UBOs, embargoed origin countries, or dual-use restrictions. | Mandatory compliance gate screening buyers, factories, traders, consortium partners, and origins against UN, EU, OFAC, World Bank, AfDB, EBRD, ADB, and SAM.gov exclusion lists. |
| 2 | **Financial Guarantees, Payment Terms & Working Capital Gate** | "Can we bid?" is financial as much as technical: Bid Bonds (1–3%), Performance Bonds (5–10%), Advance Payment Guarantees, LC vs. open-account terms, retention, liquidated damages, non-refundable tender fees, and minimum annual turnover/liquidity thresholds routinely kill otherwise compliant bids. | Add a **Commercial & Financial Risk section** inside the Bid/No-Bid card and include bank-guarantee fees and FX/hedging buffer inside full landed cost. |
| 3 | **Incoterms 2020 Normalization & Duty/VAT Exemptions** | Supplier quotes cannot be compared "on one basis" without normalizing EXW / FOB / CIF / CIP / DAP / DDP AND checking whether the tender carries diplomatic, MDB, or UN duty/VAT exemption certificates (which can flip the winning supply country). | Add an Incoterms normalization layer and a **Tax/Duty Exemption Flag** (`Exempt` / `Standard Tariff` / `Needs Review`) linked to tender terms. |
| 4 | **Bidder's Own Corporate Qualification Vault ("Who Are WE?")** | The concept defines reusable qualification files for *suppliers/factories*, but the Bid/No-Bid engine also needs the **bidding company's own vault** (incorporation docs, tax/social clearance, 3–5 years audited financials, past performance references, signatory Power of Attorney, ISO certs) to determine what *we* meet vs. what is missing. | Add a tenant-level **Own-Company Qualification Vault** with the same expiry alerting and clause-matching engine used for suppliers. |
| 5 | **Multi-Lot, Partial Bid, Variants & Bid-Validity Semantics** | Tenders frequently split into Lots (mandatory all-lots vs. per-lot), forbid or allow technical equivalents, enforce **90–180 day bid validity** (requiring supplier quotes & certificates to stay valid past award/contract signing, not just closing day), and mandate physical **pre-bid conferences / site visits**. | Model `lots[]`, `allows_partial_bid`, `allows_variants`, `bid_validity_days`, and `mandatory_site_visit_date` as first-class fields checked against supplier cert/quote validity windows. |
| 6 | **Document Ingestion Reality (Scanned PDFs, RTL Arabic/French, Locked Excel BOQs)** | National oil/rail/power tenders and MENA/Africa portals distribute stamped scanned PDFs, mixed Arabic/French/English documents, ZIP bundles, and Excel BOQ templates — not clean HTML. | Include a dedicated **Layout-Aware OCR & Table/BOQ Parser** returning exact `(doc_id, version, page, clause_ref, quote_span)` coordinates for every extracted rule. |
| 7 | **Portal Onboarding Lead Time & Submission Mechanics** | Knowing a tender closes in 10 days is too late if vendor registration (Etimad, SAM.gov UEI/CAGE, UNGM Level 2, Aramco/ADNOC, SAP Ariba) takes 3–6 weeks, or if submission requires wet-ink notarization, apostille, consular legalization, eIDAS token, or physical sealed courier delivery. | Add a **Submission Channel & Readiness Gate** checking portal registration status, legalization lead time, and courier/upload buffer days before the deadline. |
| 8 | **Post-Submission Lifecycle & Win/Loss Feedback Loop** | Bidding does not end at submission: buyers issue post-bid clarifications, BAFO (Best and Final Offer) rounds, standstill/protest windows, and bid-bond release dates. | Add lightweight post-submission status states (`Clarification`, `BAFO`, `Awarded`, `Lost`, `Bond Released`) feeding debrief reasons into future Bid/No-Bid intelligence. |
| 9 | **Source Legal/ToS Compliance & Cross-Source Deduplication** | "Every country in the world" faces WAFs, paywalls, restricted redistribution rights, and cross-posted tenders (the same project listed on UNGM, World Bank, and a national portal). | Define a **3-Tier Connector Policy** (Tier 1: Official Open APIs/OCDS → Tier 2: Licensed Aggregators → Tier 3: Authorized User Upload / BYOT) plus cross-source deduplication fingerprints. |

---

## 2. Proposed Services & Data Sources to Add

### A. Official Procurement Sources & Standards (High Signal, Low Legal Risk)
1. **TED (EU Tenders Electronic Daily) API v3 / eForms XML:** Structured EU/EEA notices, CPV codes, multi-lot structure, official corrigenda (`amendments`), and Contract Award Notices (CAN).
2. **SAM.gov Opportunities & Exclusions APIs:** Official US federal tenders, structured amendments, attachments, and debarment data.
3. **OCDS (Open Contracting Data Standard) National Feeds:** Standardized JSON feeds across 50+ national/subnational portals (UK Find a Tender, Colombia SECOP, Ukraine Prozorro, Mexico, Nigeria, Paraguay, etc.) — fastest path to multi-country coverage without fragile scrapers.
4. **Multilateral Development Banks (MDBs):** World Bank Procurement Notices & Contracts API, AfDB, ADB, EBRD, IDB, and **IsDB (Islamic Development Bank)** (high value for MENA & Africa).
5. **UNGM + UN Agency Portals (UNDP Quantum, UNICEF, WHO, WFP, UNHCR):** Public international tenders with structured documents, Q&A, and addenda.
6. **BYOT ("Bring Your Own Tender") Ingestion Workspace:** Allows authorized users to upload restricted/paywalled tender packs and addenda (e.g., Etimad, Saudi Aramco, ADNOC, Sonatrach, national railways/utilities) directly into the platform without unauthorized scraping or redistribution.
7. **Licensed Regional Aggregators (Phase 2+):** DevelopmentAid, DgMarket, TendersInfo, and Opentender.eu for long-tail countries and historical award depth.

### B. Trade, Customs, Sanctions & Verification Services
1. **Sanctions & Debarment:** **OpenSanctions API** (unifies UN, EU, OFAC, World Bank, AfDB, EBRD, ADB debarment lists and PEPs).
2. **Customs, Tariffs & Market Access:** **WCO HS 2022 Nomenclature**, **ITC Market Access Map (MacMap)** / **WTO Tariff Data**, **EU Access2Markets / TARIC API**, and **UN Comtrade API** (for macro import demand context clearly separated from tender demand).
3. **Logistics & FX:** **UN/LOCODE** port/airport registry, **ECB / OpenExchangeRates** for FX, and benchmark freight calculators (SeaRates / Freightos APIs) strictly tagged as `Initial Estimate` until replaced by a `Confirmed Quote`.
4. **Entity & Certificate Verification:** **GLEIF (LEI)** & **OpenCorporates** for corporate/factory identity verification; **IAF CertSearch** for validating ISO management-system certificates.

### C. Core Platform Services to Build (Mapped to CYRKIL 10-Layer Architecture)
1. **Clause-Grounded Document Intelligence Service (*Connect → Reason*):** Layout-preserving PDF/DOCX/XLSX parser + OCR producing structured requirements, BOQ tables, and deadlines with mandatory page/clause/quote citations.
2. **Deterministic Compliance & Invalidation Graph (*Reason → Audit*):** A deterministic relational graph linking:
   `Tender Version ↔ Requirement Clause ↔ BOQ Item / Product Spec ↔ Supplier Qualification & Certs ↔ Cost Line ↔ Bid Section ↔ Human Approval`
   — so addendum impact detection and approval locking are **deterministic database rules**, never left solely to probabilistic LLM behavior.
3. **CYRKIL Governance & Evidence Vault (*Audit*):** Content-addressed (SHA-256) document versioning, immutable approval/re-approval audit log, RBAC reviewer assignments, and explicit `AI SYSTEM — NOT A HUMAN` badges on every AI-generated extraction, match, or draft.

---

## 3. Phased Delivery: What to Start With vs. What to Postpone

### Start With (Phase 0 POC → Phase 1 MVP)
1. **Unified Canonical Tender & Versioned Document Vault:** One record per tender; SHA-256 archived versions; restricted-document reference mode; side-by-side version comparison.
2. **2–3 Official Open API Connectors + BYOT Upload:** TED EU (eForms) + SAM.gov + World Bank/UNGM, plus manual PDF/ZIP upload so teams can immediately process restricted portals (e.g., Etimad) legally.
3. **Clause-Grounded Extraction + Bid/No-Bid Card:** Mandatory eligibility conditions, buyer TZ + user local TZ deadlines (explicitly flagging unpublished times/TZs), enquiry deadlines, page/clause citations, and Own-Company + Supplier gap checklist.
4. **BOQ Line-Item Breakdown & 2-Supplier Comparison Engine:** Product/HS/CPV matching with evidence rationale, factory vs. trader/agent distinction, reusable supplier qualification vault with cert expiry alerts, sanctions check, and Incoterms-normalized landed cost (`Estimate` vs. `Confirmed Quote`).
5. **Official Addendum Diff, Impact Graph & Hard Approval Lock (Core Differentiator):** Automatic v1→v2 diff, deterministic supplier/section invalidation, named reviewer assignment, stale-deadline reminder cancellation, and **API + DB + UI hard-blocking of approval/export until re-reviewed and re-approved**.
6. **Draft Bid File & Draft Official Enquiry Composer:** Generates technical, financial, administrative, and buyer-form drafts with explicit `[MISSING — REQUIRES UPLOAD / SIGNATURE / QUOTE]` placeholders and zero fabricated facts.

### Postpone (Phase 2 & Phase 3 — Until Core Workflow Proves Daily Adoption)
1. **"Every Country in the World" Custom Scrapers:** Avoid brittle scraping of 150+ national portals and SOEs upfront; cover via OCDS + BYOT first, then expand by top 10 revenue-priority countries.
2. **Automated External Web Supplier Discovery:** Start with registered/curated supplier dossiers + manual external supplier onboarding + OpenSanctions/GLEIF checks; add automated web sourcing later.
3. **Real-Time Multi-Modal Shipping & Disruption Feeds:** Start with structured route templates + transparent benchmark landed-cost estimator (`Estimate`) + confirmed freight quote override; postpone live AIS vessel tracking and automated customs-change scraping.
4. **Early Signals Intelligence (Budgets, Procurement Plans, Expiring Contracts):** High editorial/data-engineering overhead; build after active-tender workflows are proven.
5. **Full 42-Sector Global Demand Analytics & Competitor Award Register:** Needs 12–24 months of normalized award notices to avoid misleading thin-data statistics; start with on-demand TED/World Bank award lookup.
6. **Private-Sector Marketplace & Consortium Matchmaking Network:** Two-sided network problem; add after single-organization bid teams adopt the compliance workspace.

---

## 4. Proposed Proof-of-Concept (POC) Trial

### Objective
Prove the end-to-end compliance, sourcing, and **Addendum Impact & Re-Approval Lock** loop on a **real official tender** with zero fabricated compliance evidence.

### Trial Scope & Selection Criteria
- **1 Official Tender (Real Public Source):** Selected from **TED (EU Tenders Electronic Daily — eForms API v3)** or **SAM.gov / UNGM (UNDP/UNICEF)** meeting all 4 criteria:
  1. Open official notice with downloadable tender specifications / BOQ PDF.
  2. Published **official amendment / corrigendum** linked to the same tender.
  3. At least **1 concrete physical supply BOQ line item** with measurable technical specs, quantity, unit of measure, and conformity certification requirements (e.g., industrial pumps, power transformers, solar/grid components, medical consumables, or agricultural fertiliser — *target sector to be confirmed by stakeholder*).
  4. Clear delivery point and closing deadline (to test buyer timezone vs. user local timezone conversion).
- **1 Linked Product Item:** Extracted from the BOQ with specs, quantity, UoM, proposed HS / CPV classification, evidence rationale, and missing-conformity markers.
- **2 Compared Suppliers (Reusable Qualification Files):**
  - **Supplier A (Direct Factory):** Lower EXW unit cost and strong production capacity, but holds a conformity/ISO certificate that either expires before bid validity ends or fails the tightened addendum condition.
  - **Supplier B (Verified Factory / Authorized Distributor):** Higher landed cost (different origin country & Incoterm), but valid full certification through the bid-validity window.
- **Controlled Dual Verification on the Official Tender:**
  1. **Live Official Addendum Verification:** Ingest the real published official corrigendum from the portal to prove unified record update, deadline/timezone recalculation, cancellation of stale deadline reminders, and versioned diffing.
  2. **Deterministic Certificate-Impact Addendum Test (v2 Clause Change):** Replay/ingest an official addendum amendment tightening a factory/product certificate requirement (or delivery/spec requirement) on the linked item after v1 sections have been approved — proving end-to-end supplier invalidation, named-owner routing, and hard approval blocking.

### End-to-End 7-Step Trial Walkthrough
1. **Ingest v1 Notice & Tender Docs (*Connect*):** Create 1 unified tender record; archive original PDFs with SHA-256 hashes; display source coverage & last-sync metadata.
2. **Extract Conditions & Deadlines (*Reason*):** Parse mandatory eligibility criteria, technical specs, evaluation weights, buyer TZ + local TZ closing time, and last enquiry deadline — every item linked to `(doc_version, page, clause_ref, quote)` with `AI SYSTEM — NOT A HUMAN` disclosure.
3. **Link 1 BOQ Item to Product & Market Requirements:** Extract specs/qty/UoM, propose HS/CPV match with rationale, flag any non-equivalent gaps, and list origin→destination market entry & factory acceptance requirements (marking unverified items `NEEDS_REVIEW`).
4. **Compare 2 Suppliers & Landed Cost:** Run certificate validity + OpenSanctions checks, normalize EXW/FOB/CIF quotes to target delivery point (`Initial Estimate` vs. `Confirmed Quote`), and populate the **Bid / No-Bid Card**.
5. **Draft Bid File & Draft Enquiry:** Generate draft Technical Offer, Financial Offer, Administrative Checklist, and 1 Draft Official Enquiry for an ambiguous clause — explicitly listing every missing certificate, bid bond, and signature with zero invented data. Approve v1 Technical & Supplier sections as a named human user.
6. **Ingest Official Addendum (v2) & Propagate Impact (*Audit*):**
   - Platform detects v2 under the **same tender ID** (`tender_count = 1`, `versions = 2`).
   - Side-by-side diff highlights the changed clause/certificate/deadline.
   - Deterministic dependency graph automatically:
     - Marks **Supplier A** as `NON_COMPLIANT (Invalidated by Addendum v2)` with exact gap explanation.
     - Transitions previously approved v1 Technical/Supplier/Financial sections to `NEEDS_RE_APPROVAL`.
     - Assigns the review task to a **named owner** (e.g., *Technical Bid Lead*) and cancels superseded deadline reminders.
7. **Prove the Approval Lock & Unlock:**
   - Attempt to approve or export the bid using v1 state → **Hard-blocked** in UI and backend API (`HTTP 409 Conflict: STALE_VERSION_APPROVAL_BLOCKED`).
   - Named reviewer inspects the diff, switches/updates compliance action for v2, and records explicit human re-approval → lock lifts, immutable audit trail records `(user, role, timestamp, document_sha256, decision)`.

---

## 5. My Role in the Build, Required Data & Tools

### My Role (End-to-End Architecture & Engineering Delivery)
Operating across our synchronized **Google Antigravity + Claude Code** workspace (`AGENTS.md` + `design/DESIGN_SYSTEM.md`):
1. **Architecture & Database Engineering:** Design and implement the canonical unified tender schema, SHA-256 versioned document vault, deterministic dependency/invalidation graph, and immutable audit log.
2. **Official Source Connector & Document Intelligence Pipeline:** Build the TED EU / SAM.gov / UNGM adapter + BYOT uploader and the layout-preserving PDF/BOQ extraction pipeline with strict clause/page citation validation.
3. **Deterministic Compliance, Landed-Cost & Approval-Lock Engine:** Implement deterministic backend engines for cert-expiry checks, Incoterms landed-cost normalization, Bid/No-Bid scoring, and DB/API-enforced `NEEDS_RE_APPROVAL` locking.
4. **CYRKIL-Branded Dashboard (Next.js + Tailwind CSS v4):** Build the UI strictly adhering to [`design/DESIGN_SYSTEM.md`](../design/DESIGN_SYSTEM.md) (dark-first + light theme toggle, `EN/FR` header control, Bid/No-Bid card, Supplier Comparison matrix, Side-by-Side Addendum Diff viewer, Draft Bid & Missing-Docs checklist, and Approval Lock UX).
5. **Automated Verification & Trial Proof:** Write unit, API-lock integration, and Playwright E2E tests proving every acceptance gate in Section 6.

### Data Needed to Start the POC
1. **Target Sector / Geography Preference:** Confirm preferred sector (e.g., Energy/Electrical, Water/Infrastructure, Agriculture/Fertilisers, Medical/Health, or Oil & Gas) so we pick the most relevant real live tender from TED EU / SAM.gov / UNGM.
2. **Bidder Profile (Real Anonymized or Demo):** Basic company credentials (country, certifications, turnover band, signatory roles) to drive the Own-Company side of the Bid/No-Bid card.
3. **2 Supplier Dossiers (Real Anonymized or Realistic Synthetic):** Product spec sheets, certificate metadata (issue/expiry dates, scope), factory vs. trader role, origin country, and sample pricing (one initial estimate, one confirmed quote).
4. **Named Reviewer Roles:** Confirmation of the 2–3 named reviewer roles for the approval workflow (e.g., *Technical Lead*, *Commercial/Pricing Lead*, *Compliance/Authorized Signatory*).

### Tools & Tech Stack Required
- **Application Stack:** Next.js (App Router, TypeScript) + Tailwind CSS v4 (using CYRKIL `design/DESIGN_SYSTEM.md` tokens) + PostgreSQL (local Docker or Supabase) + Drizzle/Prisma ORM + local SHA-256 / S3-compatible document vault.
- **Document & AI Pipeline:** Structured-output LLM API (Gemini / Claude / OpenAI via Model Gateway) + PDF/table parser (`pymupdf` / `pdfplumber` / Docling) with deterministic JSON schema & citation verification.
- **Official External APIs (Free/Public for POC):** TED API v3 (public) or SAM.gov API key (free registration), OpenSanctions dataset/API, ECB FX rates.
- **Quality & Verification Tooling:** Vitest / Pytest for deterministic rule & lock tests, Playwright (using installed Chrome) for E2E verification, plus AG Kit `validate_kit.py` and `checklist.py`.

---

## 6. Trial Success Criteria & Measurable Acceptance Gates

The POC trial is marked **PASS** only when every gate below passes via executable verification (automated tests + live demo walkthrough):

| Gate | Requirement | Measurable Pass Criterion |
| --- | --- | --- |
| **G1 — Unified Record** | No duplicate records on update | Ingesting v1 notice + v2 official addendum produces `tender_count === 1`, `document_versions === 2`, and intact v1/v2 SHA-256 archive. |
| **G2 — Grounded Extraction** | Zero fabricated clauses or assumptions | 100% of extracted eligibility conditions, deadlines, and BOQ specs link to `(version, page, clause_ref, quote)`. Missing closing time or timezone renders `"Not Published — Not Assumed"`. |
| **G3 — Product & Supplier Match** | Evidence-based matching & comparison | 1 BOQ item linked to product + HS/CPV code with rationale & gaps; 2 suppliers compared with `Factory` vs. `Trader` role, cert expiry checks, sanctions status, and Incoterms-normalized landed cost (`Estimate` vs. `Confirmed Quote`). |
| **G4 — Honest Draft Bid** | Zero invented documents/prices/signatures | Draft technical/financial/admin package + 1 draft enquiry explicitly enumerate every missing certificate, bid bond, and signature; automated check confirms 0 fabricated references or unapproved submissions. |
| **G5 — Official Amendment Detection** | Automatic v1 → v2 diff | Platform detects official addendum v2, displays clause-level diff with official source link, updates buyer/local TZ deadlines, and cancels old deadline reminders. |
| **G6 — Impact & Named Ownership** | Deterministic blast-radius routing | Platform automatically flags the exact affected BOQ item, marks the impacted supplier `NON_COMPLIANT`, marks affected bid sections `NEEDS_RE_APPROVAL`, and assigns them to a non-null named reviewer. |
| **G7 — Hard Approval Lock** | Stale v1 approval strictly blocked | Attempting to approve or export the bid using v1 state fails at **both UI and backend API (`HTTP 409 Conflict`)**. Approval succeeds **only** after the named reviewer completes v2 re-review and records a timestamped re-approval in the immutable audit log. |
