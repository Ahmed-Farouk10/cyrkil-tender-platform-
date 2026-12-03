"""Supplier type, per-fact verification status and the reusable qualification file of documents.

Revision ID: 0016_supplier_qualification
Revises: 0015_saved_searches

supplier_documents is a tenant table with the tenant_isolation policy and grants of 0002. New supplier columns
follow suppliers' existing RLS. Existing suppliers get no type (null: the user has not chosen one) and
TO_CONFIRM for every fact.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0016_supplier_qualification"
down_revision = "0015_saved_searches"
branch_labels = None
depends_on = None

_FACT_STATUS = "IN ('VERIFIED', 'TO_CONFIRM')"


def upgrade() -> None:
    op.add_column("suppliers", sa.Column("supplier_type", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_suppliers_supplier_type", "suppliers", "supplier_type IN ('FACTORY', 'TRADER', 'AGENT')"
    )
    for fact in ("capacity", "quantity", "lead_time"):
        op.add_column(
            "suppliers",
            sa.Column(f"{fact}_status", sa.Text(), nullable=False, server_default="TO_CONFIRM"),
        )
        op.create_check_constraint(f"ck_suppliers_{fact}_status", "suppliers", f"{fact}_status {_FACT_STATUS}")

    op.create_table(
        "supplier_documents",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("supplier_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("suppliers.id"), nullable=False),
        sa.Column("doc_type", sa.Text(), nullable=False),
        sa.Column("issuer", sa.Text(), nullable=False),
        sa.Column("issued_on", sa.Date(), nullable=False),
        sa.Column("expires_on", sa.Date(), nullable=False),
        sa.Column("factory_scope", sa.Text(), nullable=False),
        sa.Column("product_scope", sa.Text(), nullable=False),
        sa.Column("verified_by", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("issued_on <= expires_on", name="ck_supplier_documents_dates"),
        sa.CheckConstraint(
            "(verified_by IS NULL) = (verified_at IS NULL)", name="ck_supplier_documents_verification"
        ),
    )
    table = "supplier_documents"
    op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO cyrkil_app")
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
    op.drop_table("supplier_documents")
    for fact in ("lead_time", "quantity", "capacity"):
        op.drop_constraint(f"ck_suppliers_{fact}_status", "suppliers")
        op.drop_column("suppliers", f"{fact}_status")
    op.drop_constraint("ck_suppliers_supplier_type", "suppliers")
    op.drop_column("suppliers", "supplier_type")
