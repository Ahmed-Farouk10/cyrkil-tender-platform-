"""Private tenders: a manually entered tender has no official source, so its version has no source URL.

Revision ID: 0020_private_requests
Revises: 0019_document_history

tender_versions.official_source_url becomes nullable. Existing rows keep their URL. Only manually created tenders
(source_portal PRIVATE) store null. Nothing else in the table changes, and no policy or grant is touched.
"""

from alembic import op
import sqlalchemy as sa

revision = "0020_private_requests"
down_revision = "0019_document_history"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("tender_versions", "official_source_url", existing_type=sa.Text(), nullable=True)


def downgrade() -> None:
    op.execute("UPDATE tender_versions SET official_source_url = '' WHERE official_source_url IS NULL")
    op.alter_column("tender_versions", "official_source_url", existing_type=sa.Text(), nullable=False)
