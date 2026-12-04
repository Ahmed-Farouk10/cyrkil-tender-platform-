"""Bid package: guarantees, submission package files and package rules; the supplier chosen with a bid decision.

Revision ID: 0026_bid_package
Revises: 0025_route_legs

Each new table is a tenant table with the tenant_isolation policy and grants used since 0017 (copied from its
_tenant_policy helper). The rules table is one row per tender, upserted. bid_decisions gains a nullable supplier_id:
older decisions have none, so the checklist reads them as "No supplier chosen" rather than guessing one.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0026_bid_package"
down_revision = "0025_route_legs"
branch_labels = None
depends_on = None

_GUARANTEE_KINDS = "('BID_BOND', 'PERFORMANCE', 'ADVANCE_PAYMENT', 'OTHER')"
_GUARANTEE_STATUSES = "('REQUIRED', 'REQUESTED', 'RECEIVED')"
_ENVELOPES = "('TECHNICAL', 'FINANCIAL', 'ADMINISTRATIVE', 'BUYER_FORMS')"


def _tenant_policy(table: str) -> None:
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


def upgrade() -> None:
    op.create_table(
        "bid_guarantees",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("amount", sa.Numeric(18, 4), nullable=True),
        sa.Column("currency", sa.Text(), nullable=True),
        sa.Column("issuer", sa.Text(), nullable=True),
        sa.Column("expires_on", sa.Date(), nullable=True),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("clause_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tender_clauses.id"), nullable=True),
        sa.Column("recorded_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint(f"kind IN {_GUARANTEE_KINDS}", name="ck_bid_guarantees_kind"),
        sa.CheckConstraint(f"status IN {_GUARANTEE_STATUSES}", name="ck_bid_guarantees_status"),
        sa.CheckConstraint("amount IS NULL OR amount > 0", name="ck_bid_guarantees_amount"),
        sa.CheckConstraint("currency IS NULL OR currency ~ '^[A-Z]{3}$'", name="ck_bid_guarantees_currency"),
        sa.CheckConstraint("issuer IS NULL OR length(btrim(issuer)) > 0", name="ck_bid_guarantees_issuer"),
    )
    _tenant_policy("bid_guarantees")

    op.create_table(
        "bid_package_files",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("envelope", sa.Text(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("file_name", sa.Text(), nullable=False),
        sa.Column("file_format", sa.Text(), nullable=False),
        sa.Column("needs_signature", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("signed_by", sa.Text(), nullable=True),
        sa.Column("signed_on", sa.Date(), nullable=True),
        sa.Column("recorded_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint(f"envelope IN {_ENVELOPES}", name="ck_bid_package_files_envelope"),
        sa.CheckConstraint("position >= 1", name="ck_bid_package_files_position"),
        sa.CheckConstraint("length(btrim(file_name)) > 0", name="ck_bid_package_files_name"),
        sa.CheckConstraint("file_format ~ '^[a-z0-9]{1,10}$'", name="ck_bid_package_files_format"),
        sa.CheckConstraint("signed_by IS NULL OR length(btrim(signed_by)) > 0", name="ck_bid_package_files_signed_by"),
    )
    _tenant_policy("bid_package_files")

    op.create_table(
        "bid_package_rules",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("allowed_formats", postgresql.ARRAY(sa.Text()), nullable=True),
        sa.Column("required_order", postgresql.ARRAY(sa.Text()), nullable=True),
        sa.Column("source_clause_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tender_clauses.id"), nullable=True),
        sa.Column("entered_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.UniqueConstraint("tender_id", name="uq_bid_package_rules_tender"),
    )
    _tenant_policy("bid_package_rules")

    op.add_column(
        "bid_decisions",
        sa.Column("supplier_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("suppliers.id"), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("bid_decisions", "supplier_id")
    op.drop_table("bid_package_rules")
    op.drop_table("bid_package_files")
    op.drop_table("bid_guarantees")
