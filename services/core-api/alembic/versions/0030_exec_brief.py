"""Executive brief state per tender: status, input fingerprint, approval, hidden and added bullets.

Revision ID: 0030_exec_brief
Revises: 0029_routing_rules

One row per tender. The SWOT and the compliance matrix are rebuilt from stored facts on every read; this row only holds
what a person decided. The tenant policy and grants follow 0024.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0030_exec_brief"
down_revision = "0029_routing_rules"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "exec_briefs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="DRAFT"),
        sa.Column("input_hash", sa.Text(), nullable=True),
        sa.Column("approved_by", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("approved_by_name", sa.Text(), nullable=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("approved_tender_version_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "approved_pdf_document_version_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("document_versions.id"),
            nullable=True,
        ),
        sa.Column("hidden_bullets", postgresql.JSONB(), nullable=False, server_default="[]"),
        sa.Column("added_bullets", postgresql.JSONB(), nullable=False, server_default="[]"),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("tender_id", name="uq_exec_briefs_tender"),
        sa.CheckConstraint("status IN ('DRAFT', 'APPROVED', 'NEEDS_REAPPROVAL')", name="ck_exec_briefs_status"),
    )

    table = "exec_briefs"
    op.execute(f"GRANT SELECT, INSERT, UPDATE ON {table} TO cyrkil_app")
    op.execute(f"GRANT SELECT ON {table} TO cyrkil_readonly")
    op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"""
        CREATE POLICY tenant_isolation ON {table}
            USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
        """
    )


def downgrade() -> None:
    op.drop_table("exec_briefs")
