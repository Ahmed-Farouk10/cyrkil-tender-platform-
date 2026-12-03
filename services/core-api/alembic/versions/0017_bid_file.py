"""Bid decisions, supplier RFQs and quotes, and the addendum version an enquiry reply answers.

Revision ID: 0017_bid_file
Revises: 0016_supplier_qualification

Each new table is a tenant table with the tenant_isolation policy and grants used since 0002. bid_decisions is
append-only: a decision is never edited, a later one supersedes it. rfqs only records that a request was prepared
for a supplier; nothing here sends it. bid_enquiries gains the addendum version its reply answers, nullable because
existing enquiries predate the link.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0017_bid_file"
down_revision = "0016_supplier_qualification"
branch_labels = None
depends_on = None

_INCOTERMS = "('EXW', 'FOB', 'CIF', 'CIP', 'DAP', 'DDP')"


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
        "bid_decisions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("decision", sa.Text(), nullable=False),
        sa.Column("rationale", sa.Text(), nullable=False),
        sa.Column("decided_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("decision IN ('BID', 'NO_BID')", name="ck_bid_decisions_decision"),
        sa.CheckConstraint("length(btrim(rationale)) > 0", name="ck_bid_decisions_rationale"),
    )
    _tenant_policy("bid_decisions")

    op.create_table(
        "rfqs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("supplier_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("suppliers.id"), nullable=False),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("tender_id", "supplier_id", name="uq_rfqs_tender_supplier"),
    )
    _tenant_policy("rfqs")

    op.create_table(
        "supplier_quotes",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("rfq_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("rfqs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("unit_price", sa.Numeric(18, 4), nullable=False),
        sa.Column("quantity", sa.Numeric(18, 4), nullable=False),
        sa.Column("currency", sa.Text(), nullable=False),
        sa.Column("incoterm", sa.Text(), nullable=False),
        sa.Column("valid_until", sa.Date(), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("unit_price > 0", name="ck_supplier_quotes_unit_price"),
        sa.CheckConstraint("quantity > 0", name="ck_supplier_quotes_quantity"),
        sa.CheckConstraint("currency ~ '^[A-Z]{3}$'", name="ck_supplier_quotes_currency"),
        sa.CheckConstraint(f"incoterm IN {_INCOTERMS}", name="ck_supplier_quotes_incoterm"),
    )
    _tenant_policy("supplier_quotes")

    op.add_column(
        "bid_enquiries",
        sa.Column("addendum_version_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tender_versions.id"), nullable=True),
    )
    op.add_column("bid_enquiries", sa.Column("reply_recorded_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("bid_enquiries", "reply_recorded_at")
    op.drop_column("bid_enquiries", "addendum_version_id")
    op.drop_table("supplier_quotes")
    op.drop_table("rfqs")
    op.drop_table("bid_decisions")
