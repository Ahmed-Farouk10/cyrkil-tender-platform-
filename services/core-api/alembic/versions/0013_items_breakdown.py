"""Structured items: delivery place, item citations / human confirmation, uploaded document text.

Revision ID: 0013_items_breakdown
Revises: 0012_source_status

New columns inherit the table grants and RLS policies of their tables.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0013_items_breakdown"
down_revision = "0012_source_status"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("tender_versions", sa.Column("delivery_place", postgresql.JSONB(), nullable=True))
    op.add_column("tender_documents", sa.Column("extracted_text", sa.Text(), nullable=True))
    op.add_column("boq_items", sa.Column("source", sa.Text(), nullable=False, server_default="SEED"))
    op.add_column(
        "boq_items", sa.Column("verification_status", sa.Text(), nullable=False, server_default="NEEDS_REVIEW")
    )
    op.add_column(
        "boq_items", sa.Column("details_json", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb"))
    )
    op.add_column(
        "boq_items",
        sa.Column("document_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tender_documents.id"), nullable=True),
    )
    op.add_column("boq_items", sa.Column("confirmed_by", postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column("boq_items", sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True))
    # A source that publishes no quantity or unit leaves them empty; nothing is invented.
    op.alter_column("boq_items", "quantity", nullable=True)
    op.alter_column("boq_items", "unit_of_measure", nullable=True)
    # Items of earlier live imports are the old one-lot stand-in. Their values are kept, only labelled.
    op.execute(
        "UPDATE boq_items b SET source = 'PLACEHOLDER' FROM tender_versions v JOIN tenders t ON t.id = v.tender_id "
        "WHERE v.id = b.tender_version_id AND NOT t.is_simulated_seed AND b.item_code = 'LOT-1' "
        "AND b.unit_of_measure = 'LOT'"
    )


def downgrade() -> None:
    op.execute("UPDATE boq_items SET quantity = 1 WHERE quantity IS NULL")
    op.execute("UPDATE boq_items SET unit_of_measure = 'LOT' WHERE unit_of_measure IS NULL")
    op.alter_column("boq_items", "unit_of_measure", nullable=False)
    op.alter_column("boq_items", "quantity", nullable=False)
    for column in ("confirmed_at", "confirmed_by", "document_id", "details_json", "verification_status", "source"):
        op.drop_column("boq_items", column)
    op.drop_column("tender_documents", "extracted_text")
    op.drop_column("tender_versions", "delivery_place")
