"""Who submitted a bid section (separation of duties) and a per-user session version (revocation)."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0033_p0_security"
down_revision = "0032_sector_fields"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "bid_sections",
        sa.Column("submitted_by_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("session_version", sa.Integer(), nullable=False, server_default="1"),
    )


def downgrade() -> None:
    op.drop_column("users", "session_version")
    op.drop_column("bid_sections", "submitted_by_id")
