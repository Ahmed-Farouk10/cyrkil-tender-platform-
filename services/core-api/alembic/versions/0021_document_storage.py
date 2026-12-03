"""Uploaded tender documents keep their original file: storage key, content type and size.

Revision ID: 0021_document_storage
Revises: 0020_private_requests

The three columns are nullable: rows uploaded before files were kept stay as they are and report FILE_NOT_STORED on
download. No policy or grant is touched; the table's existing tenant isolation covers the new columns.
"""

from alembic import op
import sqlalchemy as sa

revision = "0021_document_storage"
down_revision = "0020_private_requests"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("tender_documents", sa.Column("storage_key", sa.Text(), nullable=True))
    op.add_column("tender_documents", sa.Column("content_type", sa.Text(), nullable=True))
    op.add_column("tender_documents", sa.Column("size_bytes", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("tender_documents", "size_bytes")
    op.drop_column("tender_documents", "content_type")
    op.drop_column("tender_documents", "storage_key")
