"""Add created_at to bid_enquiries so saved drafts can be listed newest first.

Revision ID: 0007_bid_enquiry_created_at
Revises: 0006_market_award_records
"""

from alembic import op
import sqlalchemy as sa

revision = "0007_bid_enquiry_created_at"
down_revision = "0006_market_award_records"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "bid_enquiries",
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("bid_enquiries", "created_at")
