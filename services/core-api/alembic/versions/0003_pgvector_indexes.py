"""Add pgvector HNSW indexes and tenant composite query indexes.

Revision ID: 0003_pgvector_indexes
Revises: 0002_rls_and_audit_triggers
Create Date: 2026-12-02
"""

from alembic import op

revision = "0003_pgvector_indexes"
down_revision = "0002_rls_and_audit_triggers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE INDEX ix_tender_clauses_embedding_hnsw
        ON tender_clauses USING hnsw (embedding vector_cosine_ops)
        """
    )
    op.execute(
        """
        CREATE INDEX ix_hs_tariff_catalog_embedding_hnsw
        ON hs_tariff_catalog USING hnsw (embedding vector_cosine_ops)
        """
    )
    op.create_index("ix_tenders_tenant_status", "tenders", ["tenant_id", "status"])
    op.create_index("ix_bid_sections_tenant_tender", "bid_sections", ["tenant_id", "tender_id"])
    op.create_index("ix_audit_log_tenant_tender_created", "audit_log", ["tenant_id", "tender_id", "created_at"])
    op.create_index("ix_outbox_events_tenant_status", "outbox_events", ["tenant_id", "status"])


def downgrade() -> None:
    op.drop_index("ix_outbox_events_tenant_status", table_name="outbox_events")
    op.drop_index("ix_audit_log_tenant_tender_created", table_name="audit_log")
    op.drop_index("ix_bid_sections_tenant_tender", table_name="bid_sections")
    op.drop_index("ix_tenders_tenant_status", table_name="tenders")
    op.execute("DROP INDEX IF EXISTS ix_hs_tariff_catalog_embedding_hnsw")
    op.execute("DROP INDEX IF EXISTS ix_tender_clauses_embedding_hnsw")
