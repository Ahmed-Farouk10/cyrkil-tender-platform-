# Audit chain: threat model

Scope: `audit_log` in `services/core-api` (SHA-256 hash chain per tender, and per tenant for tender-less events).

## What the chain proves

- **Order and content of recorded events, as they were written.** Each row's `record_hash` covers its `prev_hash`, tenant, actor, action, entity, payload and timestamp. Changing any field of a row, or removing a row from the middle, breaks `GET /api/v1/tenders/{id}/audit-log/verify`.
- **No fork.** Appends to one chain are serialised with `pg_advisory_xact_lock` (taken inside the writing transaction, released on commit). A unique constraint `uq_audit_chain_link (tenant_id, tender_id, prev_hash)` (migration `0034_audit_chain_unique`, `NULLS NOT DISTINCT`) means the database refuses a second successor of the same tip even if the lock is bypassed.
- **Immutability inside the database.** `trg_audit_log_immutable` forbids `UPDATE` and `DELETE` for every role, including `cyrkil_app`.

## What the chain does not prove

- **It does not prove the database was never rewritten.** Someone with the owner (or superuser) role can drop the trigger, rewrite rows, recompute every hash from GENESIS and re-enable the trigger. The chain then verifies again. Only a copy kept outside that database can show this.
- **It does not prove the events are true.** It proves what the application recorded, not what happened in the world.
- **It does not prove the seed history.** The trial seed is simulated and says so.

## Controls against the gaps above

| Gap | Control | Where |
|---|---|---|
| Two writers fork the chain | Advisory lock per chain plus unique link | `AuditService._lock_chain`, migration `0034` |
| Reset tool rewrites history | Refuses production, Vercel, and any non-local database host. It is the only code that lifts the immutability trigger, and only inside that refused path | `app/seed/reset_trial.py` `assert_reset_allowed` |
| Silent rewrite by the owner | External anchor: a daily chain tip is written to the outbox (`AUDIT_CHAIN_ANCHOR`, tenant-level) and dispatched to the webhook, which keeps it outside the database | `POST /internal/audit/anchor`, token-guarded |

## Operating the anchor

1. Call `POST /internal/audit/anchor` once a day with `Authorization: Bearer <OUTBOX_DISPATCH_TOKEN>` and `X-Tenant-ID`. It returns one `{tender_id, event_count, tip_hash, valid}` per tender chain.
2. The outbox dispatcher delivers the `AUDIT_CHAIN_ANCHOR` events to `OUTBOX_WEBHOOK_URL`. Keep the receiver outside this database and store the tips there.
3. To check a later claim: recompute the tip with `verify` and compare it with the stored tip. A tip that is not a prefix of the current chain shows a rewrite. An anchor with `valid: false` means the chain was already broken when anchored.

The anchor is optional. Without a webhook the events stay `PENDING` and nothing leaves the database.
