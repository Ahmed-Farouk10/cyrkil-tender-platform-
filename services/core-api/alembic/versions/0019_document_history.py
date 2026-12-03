"""Per-document version history: date, source, change note, sha256 and extracted text. No binary is stored here.

Revision ID: 0019_document_history
Revises: 0018_shipping_requirements

document_versions is a tenant table with the tenant_isolation policy and grants of 0002. Versions are never deleted.
Exactly one version per document is current, enforced by a partial unique index. extracted_text is the text of the
file, which is what the deterministic comparison reads; the file itself is not stored (that is the storage packet).
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0019_document_history"
down_revision = "0018_shipping_requirements"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "document_versions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("document_name", sa.Text(), nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.Text(), nullable=False),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("change_note", sa.Text(), nullable=False),
        sa.Column("extracted_text", sa.Text(), nullable=True),
        sa.Column("is_current", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("recorded_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("tender_id", "document_name", "version_number", name="uq_document_versions_number"),
        sa.CheckConstraint("sha256 ~ '^[0-9a-f]{64}$'", name="ck_document_versions_sha256"),
        sa.CheckConstraint("version_number >= 1", name="ck_document_versions_number_positive"),
        sa.CheckConstraint("length(btrim(document_name)) > 0", name="ck_document_versions_name"),
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_document_versions_current ON document_versions (tender_id, document_name) "
        "WHERE is_current"
    )
    table = "document_versions"
    op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO cyrkil_app")
    op.execute(f"GRANT SELECT ON {table} TO cyrkil_readonly")
    op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"""
        CREATE POLICY tenant_isolation ON {table}
            USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
        """
    )


def downgrade() -> None:
    op.drop_index("uq_document_versions_current", table_name="document_versions")
    op.drop_table("document_versions")
