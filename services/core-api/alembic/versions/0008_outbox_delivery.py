"""Delivery bookkeeping on outbox_events and a narrow cross-tenant scan for the dispatcher.

Revision ID: 0008_outbox_delivery
Revises: 0007_bid_enquiry_created_at

RLS decision: the dispatcher serves every tenant, but cyrkil_app keeps its tenant_isolation policy
unchanged. The only cross-tenant capability is outbox_due_events(), a SECURITY DEFINER function that
returns (id, tenant_id) of due events and nothing else. Each event is then locked, read and updated as
cyrkil_app under that tenant's context. The runtime never needs the admin connection.
The extra SELECT policy applies to the migration (table owner) role only: FORCE RLS binds a
non-superuser owner (e.g. on Neon), so without it the definer function could see no rows.
"""

from alembic import op
import sqlalchemy as sa

revision = "0008_outbox_delivery"
down_revision = "0007_bid_enquiry_created_at"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("outbox_events", sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("outbox_events", sa.Column("attempts", sa.Integer(), server_default="0", nullable=False))
    op.add_column("outbox_events", sa.Column("last_error", sa.Text(), nullable=True))
    op.add_column("outbox_events", sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True))
    op.execute("CREATE INDEX ix_outbox_events_pending ON outbox_events (created_at, id) WHERE status = 'PENDING'")
    op.execute("CREATE POLICY outbox_dispatch_scan ON outbox_events FOR SELECT TO CURRENT_USER USING (true)")
    op.execute(
        """
        CREATE FUNCTION public.outbox_due_events(p_limit integer)
        RETURNS TABLE (id uuid, tenant_id uuid)
        LANGUAGE sql STABLE SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
        AS $$
            SELECT e.id, e.tenant_id FROM public.outbox_events e
            WHERE e.status = 'PENDING'
              AND (e.scheduled_for_utc IS NULL OR e.scheduled_for_utc <= now())
              AND (e.next_attempt_at IS NULL OR e.next_attempt_at <= now())
            ORDER BY e.created_at, e.id
            LIMIT LEAST(p_limit, 50)
        $$
        """
    )
    op.execute("REVOKE ALL ON FUNCTION public.outbox_due_events(integer) FROM PUBLIC")
    op.execute("GRANT EXECUTE ON FUNCTION public.outbox_due_events(integer) TO cyrkil_app")


def downgrade() -> None:
    op.execute("DROP FUNCTION public.outbox_due_events(integer)")
    op.execute("DROP POLICY outbox_dispatch_scan ON outbox_events")
    op.execute("DROP INDEX ix_outbox_events_pending")
    for column in ("next_attempt_at", "last_error", "attempts", "delivered_at"):
        op.drop_column("outbox_events", column)
