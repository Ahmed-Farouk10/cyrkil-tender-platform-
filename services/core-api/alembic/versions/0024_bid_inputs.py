"""AI-proposed bid inputs (mandatory conditions, criteria, forms, deadlines) per tender version, after verification.

Revision ID: 0024_bid_inputs
Revises: 0023_document_chunks

Append-only: the application role may read and insert, never update or delete. A confirmation of one item is an audit
entry, not an update. The tenant policy and grants follow 0023.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0024_bid_inputs"
down_revision = "0023_document_chunks"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "bid_input_extractions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column(
            "tender_version_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tender_versions.id"), nullable=False
        ),
        sa.Column("provider", sa.Text(), nullable=False),
        sa.Column("kept_count", sa.Integer(), nullable=False),
        sa.Column("dropped_count", sa.Integer(), nullable=False),
        sa.Column("result_json", postgresql.JSONB(), nullable=False),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("kept_count >= 0 AND dropped_count >= 0", name="ck_bid_input_extractions_counts"),
    )
    op.create_index(
        "ix_bid_input_extractions_tender", "bid_input_extractions", ["tenant_id", "tender_id", "created_at"]
    )

    table = "bid_input_extractions"
    op.execute(f"GRANT SELECT, INSERT ON {table} TO cyrkil_app")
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
    op.drop_table("bid_input_extractions")
