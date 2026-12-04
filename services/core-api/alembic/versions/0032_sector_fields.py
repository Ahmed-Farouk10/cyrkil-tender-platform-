"""Technical figures with document provenance and human review."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0032_sector_fields"
down_revision = "0031_sanctions_lists"
branch_labels = None
depends_on = None


def upgrade() -> None:
    table = "tender_sector_fields"
    op.create_table(
        table,
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column(
            "document_version_id", postgresql.UUID(as_uuid=True),
            sa.ForeignKey("document_versions.id", ondelete="CASCADE"), nullable=False,
        ),
        sa.Column("field", sa.Text(), nullable=False),
        sa.Column("value", sa.Numeric(18, 4), nullable=False),
        sa.Column("unit", sa.Text(), nullable=False),
        sa.Column("page", sa.Integer(), nullable=False),
        sa.Column("verbatim_quote", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="NEEDS_REVIEW"),
        sa.Column("confirmed_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id")),
        sa.Column("confirmed_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "field IN ('POWER_MW', 'VOLTAGE_KV', 'FLOW_M3H', 'HEAD_M', 'QUANTITY_TONNES', 'UNITS_COUNT')",
            name="ck_tender_sector_fields_kind",
        ),
        sa.CheckConstraint("page >= 1 AND value >= 0", name="ck_tender_sector_fields_page_value"),
        sa.CheckConstraint(
            "(status = 'NEEDS_REVIEW' AND confirmed_by IS NULL AND confirmed_at IS NULL) OR "
            "(status IN ('CONFIRMED', 'REJECTED') AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL)",
            name="ck_tender_sector_fields_review",
        ),
    )
    op.create_index("ix_tender_sector_fields_tender", table, ["tenant_id", "tender_id"])
    op.create_index("ix_tender_sector_fields_version", table, ["document_version_id"])

    op.execute(f"GRANT SELECT, INSERT ON {table} TO cyrkil_app")
    op.execute(f"GRANT UPDATE (status, confirmed_by, confirmed_at) ON {table} TO cyrkil_app")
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
    op.drop_table("tender_sector_fields")
