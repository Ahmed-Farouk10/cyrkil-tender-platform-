"""Supply options with their cost lines, origin eligibility rules, and the tender requirements checklist.

Revision ID: 0018_shipping_requirements
Revises: 0017_bid_file

Each table is a tenant table with the tenant_isolation policy and grants used since 0002. Nothing here is fetched:
cost lines, origin rules and requirement statuses are entered by a person, and each records what it was entered
from. supply_cost_lines.kind includes DUTY, which is always user-entered.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0018_shipping_requirements"
down_revision = "0017_bid_file"
branch_labels = None
depends_on = None

_BASIS = "('ESTIMATE', 'CONFIRMED')"
_KINDS = "('FREIGHT', 'INSURANCE', 'DUTY', 'HANDLING', 'INLAND', 'BANK_FEE', 'OTHER')"
_REQUIREMENT_STATUS = "('MET', 'OPEN', 'NOT_APPLICABLE')"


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
        "supply_options",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.Column("origin_country", sa.Text(), nullable=False),
        sa.Column("currency", sa.Text(), nullable=False),
        sa.Column("basis", sa.Text(), nullable=False),
        sa.Column("ship_on", sa.Date(), nullable=True),
        sa.Column("transit_days", sa.Integer(), nullable=True),
        sa.Column("arrival_on", sa.Date(), nullable=True),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint(f"basis IN {_BASIS}", name="ck_supply_options_basis"),
        sa.CheckConstraint("origin_country ~ '^[A-Z]{2}$'", name="ck_supply_options_origin"),
        sa.CheckConstraint("currency ~ '^[A-Z]{3}$'", name="ck_supply_options_currency"),
        sa.CheckConstraint("transit_days IS NULL OR transit_days >= 0", name="ck_supply_options_transit"),
        sa.CheckConstraint("length(btrim(label)) > 0", name="ck_supply_options_label"),
    )
    _tenant_policy("supply_options")

    op.create_table(
        "supply_cost_lines",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column(
            "option_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("supply_options.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("amount", sa.Numeric(18, 4), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.CheckConstraint(f"kind IN {_KINDS}", name="ck_supply_cost_lines_kind"),
        sa.CheckConstraint("amount >= 0", name="ck_supply_cost_lines_amount"),
    )
    _tenant_policy("supply_cost_lines")

    op.create_table(
        "origin_eligibility",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("country", sa.Text(), nullable=False),
        sa.Column("eligible", sa.Boolean(), nullable=False),
        sa.Column("source_note", sa.Text(), nullable=False),
        sa.Column("recorded_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("tender_id", "country", name="uq_origin_eligibility_country"),
        sa.CheckConstraint("country ~ '^[A-Z]{2}$'", name="ck_origin_eligibility_country"),
        sa.CheckConstraint("length(btrim(source_note)) > 0", name="ck_origin_eligibility_source"),
    )
    _tenant_policy("origin_eligibility")

    op.create_table(
        "tender_requirements",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="OPEN"),
        sa.Column("official_url", sa.Text(), nullable=True),
        sa.Column("last_checked_on", sa.Date(), nullable=True),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint(f"status IN {_REQUIREMENT_STATUS}", name="ck_tender_requirements_status"),
        sa.CheckConstraint("official_url IS NULL OR official_url LIKE 'https://%'", name="ck_tender_requirements_url"),
        sa.CheckConstraint("length(btrim(label)) > 0", name="ck_tender_requirements_label"),
    )
    _tenant_policy("tender_requirements")


def downgrade() -> None:
    op.drop_table("tender_requirements")
    op.drop_table("origin_eligibility")
    op.drop_table("supply_cost_lines")
    op.drop_table("supply_options")
