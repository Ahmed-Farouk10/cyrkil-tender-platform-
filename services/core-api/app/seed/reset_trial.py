"""Reset TED-2026-418920 to the clean v1 seeded baseline (demo replay + repeatable tests).

Usage: uv run python -m app.seed.reset_trial
"""

from sqlalchemy import create_engine, text

from app.config import settings
from app.db.urls import psycopg_url
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, TENDER_V1_ID, seed_all


def reset_trial_to_v1() -> None:
    """Delete every post-v1 artefact of the trial tender, then re-run the idempotent seed."""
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
                "DELETE FROM tender_clauses WHERE tender_version_id != :v1 AND tenant_id = :t",
                "DELETE FROM tender_documents WHERE tender_version_id != :v1 AND tenant_id = :t",
                "DELETE FROM outbox_events WHERE tender_id = :tid",
                "DELETE FROM idempotency_keys WHERE tenant_id = :t",
                "UPDATE tenders SET current_version_id = :v1, status = 'IN_REVIEW', version = 1 WHERE id = :tid",
                "DELETE FROM tender_versions WHERE tender_id = :tid AND version_number > 1",
                "DELETE FROM bid_sections WHERE tender_id = :tid",
            ):
                conn.execute(text(sql), params)
            # The immutability trigger is lifted only inside this admin-only, transactional reset.
            conn.execute(text("ALTER TABLE audit_log DISABLE TRIGGER trg_audit_log_immutable"))
            conn.execute(text("DELETE FROM audit_log WHERE tender_id = :tid"), params)
            conn.execute(text("ALTER TABLE audit_log ENABLE TRIGGER trg_audit_log_immutable"))
    finally:
        admin_engine.dispose()
    seed_all()


if __name__ == "__main__":
    reset_trial_to_v1()
    print("TED-2026-418920 reset to v1 baseline (SIMULATED TRIAL SEED).")
