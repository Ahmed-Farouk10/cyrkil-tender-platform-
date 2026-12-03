"""Archive (remove from the list) a tender; archived tenders are no longer refreshed.

Revision ID: 0011_tender_archive
Revises: 0010_tender_monitoring

Nothing is deleted: audit_log, approvals and versions of an archived tender stay as they are.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0011_tender_archive"
down_revision = "0010_tender_monitoring"
branch_labels = None
depends_on = None


def _create_due_function(extra_filter: str) -> None:
    # CREATE OR REPLACE keeps the owner and the grants of 0010.
    op.execute(
        f"""
        CREATE OR REPLACE FUNCTION public.tenders_due_for_refresh(p_limit integer)
        RETURNS TABLE (id uuid, tenant_id uuid, source_portal text, external_ref text)
        LANGUAGE sql STABLE SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
        AS $$
            SELECT t.id, t.tenant_id, t.source_portal::text, t.external_ref::text FROM public.tenders t
            WHERE NOT t.is_simulated_seed AND t.notice_status IN ('OPEN'){extra_filter}
            ORDER BY GREATEST(t.last_checked_at, t.last_refresh_attempt_at) NULLS FIRST, t.id
            LIMIT LEAST(p_limit, 50)
        $$
        """
    )


def upgrade() -> None:
    op.add_column("tenders", sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("tenders", sa.Column("archived_by", postgresql.UUID(as_uuid=True), nullable=True))
    _create_due_function(" AND t.archived_at IS NULL")


def downgrade() -> None:
    _create_due_function("")
    op.drop_column("tenders", "archived_by")
    op.drop_column("tenders", "archived_at")
