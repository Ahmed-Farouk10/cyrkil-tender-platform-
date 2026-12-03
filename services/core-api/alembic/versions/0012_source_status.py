"""Last fetch outcome per official tender source, for the coverage view.

Revision ID: 0012_source_status
Revises: 0011_tender_archive

Global, not tenant data: it records only whether a public portal answered, so it has no RLS.
cyrkil_app may read and upsert it, never delete.
"""

from alembic import op
import sqlalchemy as sa

revision = "0012_source_status"
down_revision = "0011_tender_archive"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "source_status",
        sa.Column("source_id", sa.Text(), primary_key=True),
        sa.Column("last_success_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("last_item_count", sa.Integer(), nullable=True),
    )
    op.execute("GRANT SELECT, INSERT, UPDATE ON source_status TO cyrkil_app")


def downgrade() -> None:
    op.drop_table("source_status")
