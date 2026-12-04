"""Passages of uploaded tender documents for question answering: text, page, clause reference, embedding, full text.

Revision ID: 0023_document_chunks
Revises: 0022_workspace_gaps

A chunk belongs to one uploaded document on one tender version. The embedding is nullable: a chunk whose embedding
failed is still searchable by its tsvector. The tenant policy and grants follow 0019, and the HNSW and GIN indexes
follow 0003 and 0004.
"""

from alembic import op
import sqlalchemy as sa
from pgvector.sqlalchemy import Vector
from sqlalchemy.dialects import postgresql

revision = "0023_document_chunks"
down_revision = "0022_workspace_gaps"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "document_chunks",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column(
            "tender_version_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tender_versions.id"), nullable=False
        ),
        sa.Column("document_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tender_documents.id"), nullable=False),
        sa.Column("chunk_index", sa.Integer(), nullable=False),
        sa.Column("page", sa.Integer(), nullable=False),
        sa.Column("clause_ref", sa.Text(), nullable=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("embedding", Vector(768), nullable=True),
        sa.Column(
            "search_tsv",
            postgresql.TSVECTOR(),
            sa.Computed("to_tsvector('simple', text)", persisted=True),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("document_id", "chunk_index", name="uq_document_chunks_index"),
        sa.CheckConstraint("chunk_index >= 0", name="ck_document_chunks_index"),
        sa.CheckConstraint("page >= 1", name="ck_document_chunks_page"),
        sa.CheckConstraint("length(btrim(text)) > 0", name="ck_document_chunks_text"),
    )
    op.create_index("ix_document_chunks_tenant_version", "document_chunks", ["tenant_id", "tender_version_id"])
    op.execute("CREATE INDEX ix_document_chunks_embedding_hnsw ON document_chunks USING hnsw (embedding vector_cosine_ops)")
    op.execute("CREATE INDEX ix_document_chunks_search_tsv_gin ON document_chunks USING gin (search_tsv)")

    table = "document_chunks"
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
    op.drop_table("document_chunks")
