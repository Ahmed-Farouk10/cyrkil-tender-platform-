"""Saved searches of live portal notices and the open notices each one has matched.

Revision ID: 0015_saved_searches
Revises: 0014_reminder_lead_days

Both tables are tenant tables with the tenant_isolation policy of 0002. The scheduled matcher scans every
tenant through saved_searches_due(), a SECURITY DEFINER function owned by the migration owner, which needs
the owner-scan policy of 0010 because FORCE RLS also binds the owner.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0015_saved_searches"
down_revision = "0014_reminder_lead_days"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "saved_searches",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("query_json", postgresql.JSONB(), nullable=False),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_match_count", sa.Integer(), nullable=True),
        sa.CheckConstraint("char_length(name) BETWEEN 1 AND 120", name="ck_saved_searches_name_length"),
    )
    op.create_table(
        "saved_search_hits",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column(
            "saved_search_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("saved_searches.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("portal", sa.Text(), nullable=False),
        sa.Column("external_ref", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("saved_search_id", "portal", "external_ref", name="uq_saved_search_hit"),
    )

    for table in ("saved_searches", "saved_search_hits"):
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

    op.execute("CREATE POLICY saved_search_scheduler_scan ON saved_searches FOR SELECT TO CURRENT_USER USING (true)")
    op.execute(
        """
        CREATE FUNCTION public.saved_searches_due(p_limit integer)
        RETURNS TABLE (id uuid, tenant_id uuid, name text, query_json jsonb)
        LANGUAGE sql STABLE SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
        AS $$
            SELECT s.id, s.tenant_id, s.name, s.query_json FROM public.saved_searches s
            ORDER BY s.last_run_at NULLS FIRST, s.id
            LIMIT LEAST(p_limit, 20)
        $$
        """
    )
    op.execute("REVOKE ALL ON FUNCTION public.saved_searches_due(integer) FROM PUBLIC")
    op.execute("GRANT EXECUTE ON FUNCTION public.saved_searches_due(integer) TO cyrkil_app")


def downgrade() -> None:
    op.execute("DROP FUNCTION public.saved_searches_due(integer)")
    op.execute("DROP POLICY saved_search_scheduler_scan ON saved_searches")
    op.drop_table("saved_search_hits")
    op.drop_table("saved_searches")
