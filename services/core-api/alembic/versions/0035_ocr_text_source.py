"""Marks document text read by OCR, so the UI can say so and everything read from it stays NEEDS_REVIEW.

Revision ID: 0035_ocr_text_source
Revises: 0034_audit_chain_unique
"""

from alembic import op

revision = "0035_ocr_text_source"
down_revision = "0034_audit_chain_unique"
branch_labels = None
depends_on = None

_TABLES = ("tender_documents", "document_versions")


def upgrade() -> None:
    # Existing rows were all read from a text layer, so they default to TEXT.
    for table in _TABLES:
        op.execute(
            f"ALTER TABLE {table} ADD COLUMN text_source TEXT NOT NULL DEFAULT 'TEXT' "
            "CHECK (text_source IN ('TEXT', 'OCR'))"
        )


def downgrade() -> None:
    for table in _TABLES:
        op.execute(f"ALTER TABLE {table} DROP COLUMN IF EXISTS text_source")
