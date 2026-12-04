# AI boundary

The deterministic core (tenders, bid file, shipping, requirements, document history, governance, audit) decides what
the product says and what a person must do. AI may propose. It never decides, and its output never enters the
deterministic core without a human confirmation.

Enforcement: `services/core-api/tests/unit/test_ai_boundary.py` scans every file under `app/modules` and fails if a
deterministic module imports `app.core.ai_client`, names `AiWorkerClient`, addresses the worker (`ai-worker`,
`AI_WORKER_URL`), or imports a model provider SDK. Only `app/main.py` and the health probe touch the AI client.

## Features

Status: **Live** means the route exists today. **Planned** means the phase named in the table delivers it.

| Feature | Worker endpoint | AI may | Human decision point | Status |
|---|---|---|---|---|
| Clause extraction | `POST /extract/clauses` | Propose clause candidates from document text | A person confirms each clause before it reaches the bid file | Live route; confirmation gate Planned (P14) |
| Item extraction | `POST /extract/items` | Propose line items from the tender document | A person confirms each item (`items/{itemId}/confirm`) | Live |
| HS code match | `POST /extract/hs-match` | Rank HS code suggestions | A person picks one; suggestions are never applied automatically | Live route; ranking as suggestions Planned (P16) |
| Translation | `POST /translate` | Translate tender text | Output is labelled as machine translation; no decision rests on it | Live route; label Planned (P14) |
| Grounded Q&A | `POST /api/v1/tenders/{id}/ask` (core-api); `POST /ask-documents` (ai-worker) | Answer a question from retrieved document passages, with citations | A person reads the cited quote; the answer stays NEEDS_REVIEW until confirmed (audited) | Live (P15) |
| Bid inputs (mandatory conditions, evaluation criteria, required forms, deadlines) | `POST /extract/bid-inputs` (ai-worker); `POST /api/v1/tenders/{id}/bid-inputs/extract` (core-api) | Propose inputs from document passages, each with verbatim quotes; deadlines as text only, never parsed into dates | A person confirms each item (`bid-inputs/{extraction_id}/items/{item_key}/confirm`, audited). Nothing reaches the bid card automatically, confirmed or not | Live (P16) |
| Bid / no-bid | none | Nothing. The decision is a human act | An `AUTHORIZED_SIGNATORY` records BID or NO_BID; the record is append-only | Live (P8) |
| Shipping, origin, requirement checks | none | Nothing. Rules are deterministic | Requirement status is set by a person from the official source | Live (P9) |

## Zero-hallucination contract

Live from P15 and enforced before any AI answer is shown or stored. The grounded Q&A answer is shown only after
`verify_claims` (`services/core-api/app/modules/document_qa/verifier.py`) has checked it.

1. **Verifier.** `verify_claims` checks every claim against the retrieved source text, not against the model's own
   account of it. A claim is kept only if:
   - it is a statement, not a question;
   - its quoted span is a verbatim substring of a retrieved passage (whitespace and typographic quotes normalised);
   - every number, all-caps code and capitalised name in the claim also appears in the cited quote (sentence-opening
     articles and pronouns in English, French, Spanish, Portuguese and German are exempt);
   - the cited passage belongs to the retrieved set and to the requested document version.
   A claim that fails any rule is dropped, and the drop is counted. Abstention also applies when the best full-text
   rank is below `MIN_RELEVANCE` (0.02); semantic similarity does not pass that gate.
2. **Abstention.** When no claim survives, or the question names something (a place, a body, a code) that no
   retrieved passage mentions (`missing_names`), the answer is exactly
   `I don't know: this is not in the tender documents I have.`, followed by what was not found and what was searched.
   The evaluation in `tests/ai_eval/` measures this on official notices; CI replays it and fails on any shown claim
   that is not verified (`docs/ai-eval/results.json`).
3. **Labelling.** Every surviving AI sentence is marked `AI wording: check the quote` and shows its citation.
4. **Review gate.** Nothing AI-produced is trusted until a person confirms it. Confirmation is audited.
5. **Structured fields.** A field the verifier cannot ground is stored as `Not published`, never guessed.
6. **Deterministic core.** The core never reads unverified AI output. The only path in is a verified, confirmed record.

Each rule above has a unit test per drop rule, and an end-to-end test runs the offline fixture provider with a
fabricated claim, which must be dropped.

## Known limits

- The static scan does not see dynamic imports (`importlib`, `__import__`). Review covers those.
- The scan checks the deterministic modules only. `app/main.py` and `app/core/ai_client.py` are intentionally outside it.
