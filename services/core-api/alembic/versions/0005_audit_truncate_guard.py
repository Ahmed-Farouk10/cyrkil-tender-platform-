"""Harden audit_log against TRUNCATE and restrict public schema creation.

Revision ID: 0005_audit_truncate_guard
Revises: 0004_competitor_idempotency
Create Date: 2026-12-02
"""

from alembic import op

revision = "0005_audit_truncate_guard"
down_revision = "0004_competitor_idempotency"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TRIGGER trg_audit_log_no_truncate
            BEFORE TRUNCATE ON audit_log
            FOR EACH STATEMENT
            EXECUTE FUNCTION prevent_audit_log_mutation();
        """
    )
    op.execute("REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM PUBLIC, cyrkil_app, cyrkil_readonly")
    op.execute("REVOKE CREATE ON SCHEMA public FROM PUBLIC, cyrkil_app, cyrkil_readonly")


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_audit_log_no_truncate ON audit_log")
    op.execute("GRANT CREATE ON SCHEMA public TO PUBLIC")
