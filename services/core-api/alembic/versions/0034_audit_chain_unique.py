"""One successor per audit chain link: a second writer can no longer fork the hash chain (AUD-04, SEC-06).

Revision ID: 0034_audit_chain_unique
Revises: 0033_p0_security
"""

from alembic import op

revision = "0034_audit_chain_unique"
down_revision = "0033_p0_security"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # NULLS NOT DISTINCT keeps the rule for tenant-level rows, where tender_id is NULL. Needs PostgreSQL 15+.
    op.execute(
        "ALTER TABLE audit_log ADD CONSTRAINT uq_audit_chain_link "
        "UNIQUE NULLS NOT DISTINCT (tenant_id, tender_id, prev_hash)"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS uq_audit_chain_link")
