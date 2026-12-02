"""Competitor enhancements (buyers, taxonomy codes, LEI/reg, FTS) and idempotency_keys.

Revision ID: 0004_competitor_enhancements_and_idempotency
Revises: 0003_pgvector_indexes
Create Date: 2026-12-02
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR, UUID

revision = "0004_competitor_idempotency"
down_revision = "0003_pgvector_indexes"
branch_labels = None
depends_on = None

NEW_TENANT_TABLES = ["buyers", "idempotency_keys"]


def upgrade() -> None:
    op.create_table(
        "buyers",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("canonical_buyer_id", sa.Text(), nullable=False),
        sa.Column("legal_name", sa.Text(), nullable=False),
        sa.Column("vat_or_siret", sa.Text(), nullable=True),
        sa.Column("country_code", sa.Text(), nullable=False),
        sa.UniqueConstraint("tenant_id", "canonical_buyer_id", name="uq_buyers_tenant_canonical"),
    )

    op.add_column(
        "tenders",
        sa.Column("buyer_id", UUID(as_uuid=True), sa.ForeignKey("buyers.id"), nullable=True),
    )
    op.create_index("ix_tenders_tenant_buyer", "tenders", ["tenant_id", "buyer_id"])

    op.add_column("boq_items", sa.Column("unspsc_code", sa.Text(), nullable=True))
    op.add_column("boq_items", sa.Column("naics_code", sa.Text(), nullable=True))

    op.add_column("suppliers", sa.Column("lei_or_reg_number", sa.Text(), nullable=True))
    op.create_index("ix_suppliers_lei_or_reg_number", "suppliers", ["tenant_id", "lei_or_reg_number"])

    op.add_column("local_partners", sa.Column("lei_or_reg_number", sa.Text(), nullable=True))
    op.create_index("ix_local_partners_lei_or_reg_number", "local_partners", ["tenant_id", "lei_or_reg_number"])

    op.add_column(
        "tender_clauses",
        sa.Column(
            "search_tsv",
            TSVECTOR(),
            sa.Computed(
                "to_tsvector('simple', coalesce(clause_ref, '') || ' ' || coalesce(requirement_text, '') || ' ' || coalesce(verbatim_quote, ''))",
                persisted=True,
            ),
            nullable=True,
        ),
    )
    op.create_index(
        "ix_tender_clauses_search_tsv_gin",
        "tender_clauses",
        ["search_tsv"],
        postgresql_using="gin",
    )

    op.create_table(
        "idempotency_keys",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("idempotency_key", sa.Text(), nullable=False),
        sa.Column("endpoint", sa.Text(), nullable=False),
        sa.Column("request_hash", sa.Text(), nullable=False),
        sa.Column("response_status", sa.Integer(), nullable=False),
        sa.Column("response_body_json", JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("tenant_id", "idempotency_key", "endpoint", name="uq_idempotency_tenant_key_ep"),
    )
    op.create_index("ix_idempotency_keys_expires_at", "idempotency_keys", ["expires_at"])

    for table in NEW_TENANT_TABLES:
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
    for table in reversed(NEW_TENANT_TABLES):
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table}")
        op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")
        op.execute(f"REVOKE ALL ON {table} FROM cyrkil_readonly")
        op.execute(f"REVOKE ALL ON {table} FROM cyrkil_app")

    op.drop_index("ix_idempotency_keys_expires_at", table_name="idempotency_keys")
    op.drop_table("idempotency_keys")

    op.drop_index("ix_tender_clauses_search_tsv_gin", table_name="tender_clauses")
    op.drop_column("tender_clauses", "search_tsv")

    op.drop_index("ix_local_partners_lei_or_reg_number", table_name="local_partners")
    op.drop_column("local_partners", "lei_or_reg_number")

    op.drop_index("ix_suppliers_lei_or_reg_number", table_name="suppliers")
    op.drop_column("suppliers", "lei_or_reg_number")

    op.drop_column("boq_items", "naics_code")
    op.drop_column("boq_items", "unspsc_code")

    op.drop_index("ix_tenders_tenant_buyer", table_name="tenders")
    op.drop_column("tenders", "buyer_id")

    op.drop_table("buyers")
