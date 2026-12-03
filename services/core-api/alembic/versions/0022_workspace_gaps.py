"""Workspace gaps: quote basis and reference, supply option quote reference, and a document version linked to its file.

Revision ID: 0022_workspace_gaps
Revises: 0021_document_storage

No new table, so no policy or grant is added: every column lands on a tenant table that already has FORCE RLS.
supplier_quotes.basis defaults to ESTIMATE, so existing quotes stay estimates. The CONFIRMED-needs-reference check
on supply_options is NOT VALID: it guards new rows and leaves rows recorded before this migration untouched.
Private tender items reuse boq_items with source MANUAL, so that table is not changed.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0022_workspace_gaps"
down_revision = "0021_document_storage"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "supplier_quotes",
        sa.Column("basis", sa.Text(), nullable=False, server_default="ESTIMATE"),
    )
    op.add_column("supplier_quotes", sa.Column("quote_ref", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_supplier_quotes_basis", "supplier_quotes", "basis IN ('ESTIMATE', 'CONFIRMED')"
    )
    op.create_check_constraint(
        "ck_supplier_quotes_quote_ref",
        "supplier_quotes",
        "quote_ref IS NULL OR length(btrim(quote_ref)) > 0",
    )

    op.add_column("supply_options", sa.Column("quote_ref", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_supply_options_quote_ref",
        "supply_options",
        "quote_ref IS NULL OR length(btrim(quote_ref)) > 0",
    )
    op.execute(
        "ALTER TABLE supply_options ADD CONSTRAINT ck_supply_options_confirmed_ref "
        "CHECK (basis = 'ESTIMATE' OR quote_ref IS NOT NULL) NOT VALID"
    )

    op.add_column(
        "document_versions",
        sa.Column("tender_document_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.create_foreign_key(
        "fk_document_versions_tender_document",
        "document_versions",
        "tender_documents",
        ["tender_document_id"],
        ["id"],
    )


def downgrade() -> None:
    op.drop_constraint("fk_document_versions_tender_document", "document_versions", type_="foreignkey")
    op.drop_column("document_versions", "tender_document_id")
    op.drop_constraint("ck_supply_options_confirmed_ref", "supply_options", type_="check")
    op.drop_constraint("ck_supply_options_quote_ref", "supply_options", type_="check")
    op.drop_column("supply_options", "quote_ref")
    op.drop_constraint("ck_supplier_quotes_quote_ref", "supplier_quotes", type_="check")
    op.drop_constraint("ck_supplier_quotes_basis", "supplier_quotes", type_="check")
    op.drop_column("supplier_quotes", "quote_ref")
    op.drop_column("supplier_quotes", "basis")
