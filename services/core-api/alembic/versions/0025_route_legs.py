"""Supply route legs and the customs treatment of a supply option.

Revision ID: 0025_route_legs
Revises: 0024_bid_inputs

Legs are entered by a person, one row per leg of the route, and are replaced as a whole. customs_treatment defaults to
UNKNOWN, so existing options stay unknown until someone records how they are treated. The tenant policy and grants
follow 0018 (cyrkil_app may read, insert, update and delete; cyrkil_readonly may read).
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0025_route_legs"
down_revision = "0024_bid_inputs"
branch_labels = None
depends_on = None

_MODES = "('SEA', 'AIR', 'ROAD', 'RAIL')"
_TREATMENTS = "('EXEMPT', 'PREFERENTIAL', 'STANDARD', 'UNKNOWN')"


def upgrade() -> None:
    op.create_table(
        "supply_route_legs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column(
            "option_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("supply_options.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("from_point", sa.Text(), nullable=False),
        sa.Column("to_point", sa.Text(), nullable=False),
        sa.Column("mode", sa.Text(), nullable=False),
        sa.Column("transit_days", sa.Integer(), nullable=False),
        sa.Column("clearance_days", sa.Integer(), nullable=True),
        sa.Column("storage_days", sa.Integer(), nullable=True),
        sa.Column("distance_km", sa.Numeric(18, 4), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.UniqueConstraint("option_id", "seq", name="uq_supply_route_legs_seq"),
        sa.CheckConstraint("seq >= 1", name="ck_supply_route_legs_seq"),
        sa.CheckConstraint(f"mode IN {_MODES}", name="ck_supply_route_legs_mode"),
        sa.CheckConstraint("transit_days >= 0", name="ck_supply_route_legs_transit"),
        sa.CheckConstraint("clearance_days IS NULL OR clearance_days >= 0", name="ck_supply_route_legs_clearance"),
        sa.CheckConstraint("storage_days IS NULL OR storage_days >= 0", name="ck_supply_route_legs_storage"),
        sa.CheckConstraint("distance_km IS NULL OR distance_km >= 0", name="ck_supply_route_legs_distance"),
        sa.CheckConstraint("length(btrim(from_point)) > 0", name="ck_supply_route_legs_from"),
        sa.CheckConstraint("length(btrim(to_point)) > 0", name="ck_supply_route_legs_to"),
    )

    table = "supply_route_legs"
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

    op.add_column(
        "supply_options",
        sa.Column("customs_treatment", sa.Text(), nullable=False, server_default="UNKNOWN"),
    )
    op.create_check_constraint(
        "ck_supply_options_customs_treatment", "supply_options", f"customs_treatment IN {_TREATMENTS}"
    )
    op.add_column("supply_options", sa.Column("treatment_source", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_supply_options_treatment_source",
        "supply_options",
        "treatment_source IS NULL OR length(btrim(treatment_source)) > 0",
    )


def downgrade() -> None:
    op.drop_constraint("ck_supply_options_treatment_source", "supply_options", type_="check")
    op.drop_column("supply_options", "treatment_source")
    op.drop_constraint("ck_supply_options_customs_treatment", "supply_options", type_="check")
    op.drop_column("supply_options", "customs_treatment")
    op.drop_table("supply_route_legs")
