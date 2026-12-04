"""Provenance of HS codes and cost lines, and person decisions on early signals.

Revision ID: 0028_provenance_signals
Revises: 0027_company_dossier

Existing HS codes are marked UNKNOWN and existing cost lines ENTERED: nothing is back-filled from guesses.
signal_reviews gains UPDATE for the grant, because one signal keeps one row and a later decision changes it; each change
is still audited. The tenant policy and grants follow 0024 and 0026.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0028_provenance_signals"
down_revision = "0027_company_dossier"
branch_labels = None
depends_on = None

_HS_SOURCES = "('OFFICIAL_NOTICE', 'ENTERED', 'AI_SUGGESTED', 'CONFIRMED', 'UNKNOWN')"
_COST_SOURCES = "('ENTERED', 'QUOTE', 'TARIFF_SOURCE')"


def upgrade() -> None:
    op.add_column(
        "boq_items",
        sa.Column("hs_source", sa.Text(), nullable=False, server_default="UNKNOWN"),
    )
    op.create_check_constraint("ck_boq_items_hs_source", "boq_items", f"hs_source IN {_HS_SOURCES}")
    op.add_column(
        "supply_cost_lines",
        sa.Column("source", sa.Text(), nullable=False, server_default="ENTERED"),
    )
    op.create_check_constraint("ck_supply_cost_lines_source", "supply_cost_lines", f"source IN {_COST_SOURCES}")

    op.create_table(
        "signal_reviews",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("signal_source", sa.Text(), nullable=False),
        sa.Column("signal_id", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("reviewed_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("tenant_id", "signal_source", "signal_id", name="uq_signal_reviews_signal"),
        sa.CheckConstraint("status IN ('CONFIRMED', 'DISMISSED')", name="ck_signal_reviews_status"),
        sa.CheckConstraint("signal_source IN ('WORLD_BANK')", name="ck_signal_reviews_source"),
    )

    table = "signal_reviews"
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
    op.drop_table("signal_reviews")
    op.drop_constraint("ck_supply_cost_lines_source", "supply_cost_lines", type_="check")
    op.drop_column("supply_cost_lines", "source")
    op.drop_constraint("ck_boq_items_hs_source", "boq_items", type_="check")
    op.drop_column("boq_items", "hs_source")
