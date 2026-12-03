"""User-chosen deadline reminder lead times per tender (default 7 and 1 days before the deadline).

Revision ID: 0014_reminder_lead_days
Revises: 0013_items_breakdown

New column inherits the table grants and RLS policies of tenders. Existing tenders get the default.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0014_reminder_lead_days"
down_revision = "0013_items_breakdown"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "tenders",
        sa.Column(
            "reminder_lead_days",
            postgresql.ARRAY(sa.Integer()),
            nullable=False,
            server_default=sa.text("'{7,1}'::integer[]"),
        ),
    )


def downgrade() -> None:
    op.drop_column("tenders", "reminder_lead_days")
