"""RAG quality: multilingual embeddings (bge-m3, 1024 dimensions), daily AI usage, and a verified-answer cache.

Revision ID: 0025_rag_quality
Revises: 0024_bid_inputs

Vectors from the previous model are not comparable with the new one, so every embedding is cleared and the column is
resized. Chunks with no embedding are still found by their words until `scripts/reindex_embeddings.py` (or the per-tender
reindex route) fills them in. `ai_usage_daily` holds one row per UTC day for the whole account (scope ACCOUNT, no tenant)
and one per tenant. `qa_answer_cache` keeps verified answers per tender version and normalised question; a new version
is a new key, so a cached answer is never served for a document it was not written from.

Both new tables follow 0023: tenant policy, FORCE row level security, and grants to cyrkil_app and cyrkil_readonly.
The account row carries no tenant, so the policy lets a tenant read and write that row and its own row, nothing else.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0025_rag_quality"
down_revision = "0024_bid_inputs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. Embeddings: clear the old model's vectors and resize. Chunks keep their text and their full-text index.
    op.execute("DROP INDEX IF EXISTS ix_document_chunks_embedding_hnsw")
    op.execute("UPDATE document_chunks SET embedding = NULL")
    op.execute("ALTER TABLE document_chunks ALTER COLUMN embedding TYPE vector(1024)")
    op.execute("CREATE INDEX ix_document_chunks_embedding_hnsw ON document_chunks USING hnsw (embedding vector_cosine_ops)")

    # 2. Daily usage: neurons and calls per UTC day, per scope.
    op.create_table(
        "ai_usage_daily",
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("scope", sa.Text(), nullable=False),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=True),
        sa.Column("neurons", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("calls", sa.Integer(), nullable=False, server_default="0"),
        sa.PrimaryKeyConstraint("day", "scope", name="pk_ai_usage_daily"),
        sa.CheckConstraint("neurons >= 0 AND calls >= 0", name="ck_ai_usage_daily_non_negative"),
        sa.CheckConstraint("(scope = 'ACCOUNT') = (tenant_id IS NULL)", name="ck_ai_usage_daily_scope"),
    )

    # 3. Verified answers, per tender version and normalised question.
    op.create_table(
        "qa_answer_cache",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column(
            "tender_version_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tender_versions.id"), nullable=False
        ),
        sa.Column("question_key", sa.Text(), nullable=False),
        sa.Column("answer_json", postgresql.JSONB(none_as_null=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("tenant_id", "tender_version_id", "question_key", name="uq_qa_answer_cache_key"),
        sa.CheckConstraint("length(btrim(question_key)) > 0", name="ck_qa_answer_cache_key"),
    )

    for table, policy_using in (
        ("ai_usage_daily", "tenant_id IS NULL OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid"),
        ("qa_answer_cache", "tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid"),
    ):
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO cyrkil_app")
        op.execute(f"GRANT SELECT ON {table} TO cyrkil_readonly")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"""
            CREATE POLICY tenant_isolation ON {table}
                USING ({policy_using})
                WITH CHECK ({policy_using})
            """
        )


def downgrade() -> None:
    op.drop_table("qa_answer_cache")
    op.drop_table("ai_usage_daily")
    op.execute("DROP INDEX IF EXISTS ix_document_chunks_embedding_hnsw")
    op.execute("UPDATE document_chunks SET embedding = NULL")
    op.execute("ALTER TABLE document_chunks ALTER COLUMN embedding TYPE vector(768)")
    op.execute("CREATE INDEX ix_document_chunks_embedding_hnsw ON document_chunks USING hnsw (embedding vector_cosine_ops)")
