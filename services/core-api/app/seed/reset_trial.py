"""Reset TED-2026-418920 to the clean v1 seeded baseline (demo replay + repeatable tests).

Usage: uv run python -m app.seed.reset_trial
"""

import os

from sqlalchemy import create_engine, text

from app.config import settings
from app.db.urls import psycopg_url
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, TENDER_V1_ID, seed_all


# Rows created by tests carry a TEST- prefix so a reset can remove them without touching real imports.
_T = "SELECT id FROM tenders WHERE external_ref LIKE 'TEST-%' AND tenant_id = :t"
_V = f"SELECT id FROM tender_versions WHERE tender_id IN ({_T})"
_PURGE_TEST_ROWS = (
    f"DELETE FROM approval_records WHERE tender_version_id IN ({_V})",
    f"DELETE FROM bid_enquiries WHERE tender_id IN ({_T})",
    f"DELETE FROM partner_evaluations WHERE tender_id IN ({_T})",
    f"DELETE FROM landed_cost_quotes WHERE supplier_evaluation_id IN (SELECT id FROM supplier_evaluations WHERE tender_version_id IN ({_V}))",
    f"DELETE FROM supplier_evaluations WHERE tender_version_id IN ({_V})",
    f"DELETE FROM boq_items WHERE tender_version_id IN ({_V})",
    f"DELETE FROM document_chunks WHERE tender_version_id IN ({_V})",
    f"DELETE FROM bid_input_extractions WHERE tender_id IN ({_T})",
    f"DELETE FROM tender_clauses WHERE tender_version_id IN ({_V})",
    f"DELETE FROM tender_documents WHERE tender_version_id IN ({_V})",
    f"DELETE FROM bid_sections WHERE tender_id IN ({_T})",
    f"DELETE FROM outbox_events WHERE tender_id IN ({_T})",
    f"DELETE FROM market_award_records WHERE tender_id IN ({_T})",
    f"DELETE FROM tender_versions WHERE tender_id IN ({_T})",
    "DELETE FROM outbox_events WHERE tenant_id IN (SELECT id FROM tenants WHERE name LIKE 'TEST-Outbox %')",
    "DELETE FROM tenants WHERE name LIKE 'TEST-Outbox %'",
    "DELETE FROM supplier_certificates WHERE supplier_id IN (SELECT id FROM suppliers WHERE legal_name LIKE 'TEST-%' AND tenant_id = :t)",
    "DELETE FROM suppliers WHERE legal_name LIKE 'TEST-%' AND tenant_id = :t AND id NOT IN (SELECT supplier_id FROM supplier_evaluations)",
    "DELETE FROM partner_evaluations WHERE partner_id IN (SELECT id FROM local_partners WHERE legal_name LIKE 'TEST-%' AND tenant_id = :t)",
    "DELETE FROM local_partners WHERE legal_name LIKE 'TEST-%' AND tenant_id = :t",
    "DELETE FROM users WHERE username LIKE 'test-%' AND tenant_id = :t",
)


_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


def assert_reset_allowed() -> None:
    """Refuse to run in production, on Vercel, or against any database that is not on this machine.

    The reset lifts the audit_log immutability trigger, so it must never reach a shared or live database (SEC-05/13).
    """
    if settings.cyrkil_env == "production" or settings.vercel_env or os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV"):
        raise RuntimeError("reset_trial refused: production or a Vercel environment.")
    host = psycopg_url(settings.database_admin_url).host
    if host not in _LOCAL_HOSTS:
        raise RuntimeError(f"reset_trial refused: database host {host!r} is not local.")


def reset_trial_to_v1() -> None:
    """Delete every post-v1 artefact of the trial tender, then re-run the idempotent seed."""
    assert_reset_allowed()
    admin_engine = create_engine(psycopg_url(settings.database_admin_url))
    params = {"tid": str(TENDER_SEED_ID), "v1": str(TENDER_V1_ID), "t": str(TENANT_CYRKIL_ID)}
    try:
        with admin_engine.begin() as conn:
            for sql in (
                "DELETE FROM approval_records WHERE bid_section_id IN (SELECT id FROM bid_sections WHERE tender_id = :tid)",
                "DELETE FROM bid_enquiries WHERE tender_id = :tid",
                "DELETE FROM landed_cost_quotes WHERE supplier_evaluation_id IN (SELECT id FROM supplier_evaluations WHERE tender_version_id != :v1 AND tenant_id = :t)",
                "DELETE FROM supplier_evaluations WHERE tender_version_id != :v1 AND tenant_id = :t",
                "DELETE FROM boq_items WHERE tender_version_id != :v1 AND tenant_id = :t",
                "DELETE FROM partner_evaluations WHERE tender_version_id != :v1 AND tenant_id = :t",
                # Items read from documents uploaded on the seed, and what was built on them.
                "DELETE FROM landed_cost_quotes WHERE supplier_evaluation_id IN (SELECT e.id FROM supplier_evaluations e "
                "JOIN boq_items b ON b.id = e.boq_item_id WHERE b.source = 'DOCUMENT' AND b.tender_version_id = :v1)",
                "DELETE FROM supplier_evaluations WHERE boq_item_id IN "
                "(SELECT id FROM boq_items WHERE source = 'DOCUMENT' AND tender_version_id = :v1)",
                "DELETE FROM boq_items WHERE source = 'DOCUMENT' AND tender_version_id = :v1",
                "UPDATE boq_items SET verification_status = 'NEEDS_REVIEW', confirmed_by = NULL, confirmed_at = NULL, "
                "details_json = '{}' WHERE tender_version_id = :v1",
                # Passages of uploaded documents point at their document; they go before it.
                "DELETE FROM document_chunks WHERE tenant_id = :t",
                # Bid inputs proposed from those passages; they reference the tender and its versions.
                "DELETE FROM bid_input_extractions WHERE tender_id = :tid",
                # Versions recorded from uploads point at their file; they go before the files they point at.
                "DELETE FROM document_versions WHERE tender_id = :tid AND tender_document_id IS NOT NULL",
                "DELETE FROM tender_documents WHERE doc_kind = 'BYOT_UPLOAD' AND tender_version_id = :v1",
                "DELETE FROM tender_clauses WHERE tender_version_id != :v1 AND tenant_id = :t",
                "DELETE FROM tender_documents WHERE tender_version_id != :v1 AND tenant_id = :t",
                "DELETE FROM outbox_events WHERE tender_id = :tid",
                "DELETE FROM idempotency_keys WHERE tenant_id = :t",
                "UPDATE tenders SET current_version_id = :v1, status = 'IN_REVIEW', version = 1, "
                "archived_at = NULL, archived_by = NULL WHERE id = :tid",
                "DELETE FROM tender_versions WHERE tender_id = :tid AND version_number > 1",
                "DELETE FROM bid_sections WHERE tender_id = :tid",
                *_PURGE_TEST_ROWS,
            ):
                conn.execute(text(sql), params)
            # The immutability trigger is lifted only inside this admin-only, transactional reset.
            conn.execute(text("ALTER TABLE audit_log DISABLE TRIGGER trg_audit_log_immutable"))
            conn.execute(text("DELETE FROM audit_log WHERE tender_id = :tid"), params)
            conn.execute(text(f"DELETE FROM audit_log WHERE tender_id IN ({_T})"), params)
            conn.execute(text("ALTER TABLE audit_log ENABLE TRIGGER trg_audit_log_immutable"))
            conn.execute(text(f"DELETE FROM tenders WHERE id IN ({_T})"), params)
    finally:
        admin_engine.dispose()
    seed_all()


if __name__ == "__main__":
    reset_trial_to_v1()
    print("TED-2026-418920 reset to v1 baseline (SIMULATED TRIAL SEED).")
