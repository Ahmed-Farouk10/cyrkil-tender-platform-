"""Global official sanctions feeds and append-only tenant screening records."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0031_sanctions_lists"
down_revision = "0030_exec_brief"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "sanctions_entries",
        sa.Column("list", sa.Text(), primary_key=True),
        sa.Column("entry_id", sa.Text(), primary_key=True),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("aliases", postgresql.ARRAY(sa.Text()), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("country", sa.Text()),
        sa.Column("program", sa.Text(), nullable=False),
        sa.Column("listed_on", sa.Date()),
        sa.Column("source_url", sa.Text(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("list IN ('OFAC_SDN', 'UN', 'EU')", name="ck_sanctions_entries_list"),
        sa.CheckConstraint("kind IN ('individual', 'entity')", name="ck_sanctions_entries_kind"),
    )
    op.create_table(
        "sanctions_list_runs",
        sa.Column("list", sa.Text(), primary_key=True),
        sa.Column("fetched_at", sa.DateTime(timezone=True), primary_key=True),
        sa.Column("idempotency_key", sa.Text(), nullable=False),
        sa.Column("rows", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(64)),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("error", sa.Text()),
        sa.UniqueConstraint("list", "idempotency_key", name="uq_sanctions_list_runs_key"),
        sa.CheckConstraint("list IN ('OFAC_SDN', 'UN', 'EU')", name="ck_sanctions_runs_list"),
        sa.CheckConstraint("status IN ('SUCCEEDED', 'FAILED')", name="ck_sanctions_runs_status"),
    )
    # Public reference data with no tenant rows: the app role refreshes it, so it needs write grants here.
    for table in ("sanctions_entries", "sanctions_list_runs"):
        op.execute(f"GRANT SELECT ON {table} TO cyrkil_app, cyrkil_readonly")
        op.execute(f"GRANT INSERT, DELETE ON {table} TO cyrkil_app")

    table = "sanctions_screenings"
    op.create_table(
        table,
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("subject_type", sa.Text(), nullable=False),
        sa.Column("subject_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("actor_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("result", postgresql.JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "subject_type IN ('supplier', 'partner', 'organisation')", name="ck_sanctions_screenings_subject"
        ),
    )
    op.create_index("ix_sanctions_screenings_latest", table, ["tenant_id", "subject_type", "subject_id", "created_at"])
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
    op.drop_table("sanctions_screenings")
    op.drop_table("sanctions_list_runs")
    op.drop_table("sanctions_entries")
