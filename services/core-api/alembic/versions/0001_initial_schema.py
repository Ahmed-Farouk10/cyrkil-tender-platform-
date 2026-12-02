"""Initial schema for CYRKIL Tenders (18 core tables + hs_tariff_catalog).

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-02
"""

from alembic import op
import sqlalchemy as sa
from pgvector.sqlalchemy import Vector
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0001_initial_schema"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto")

    op.create_table(
        "tenants",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("default_timezone", sa.Text(), nullable=False, server_default="Europe/Paris"),
        sa.Column("home_country", sa.Text(), nullable=False, server_default="FR"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "users",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("full_name", sa.Text(), nullable=False),
        sa.Column("email", sa.Text(), nullable=False),
        sa.Column("role", sa.Text(), nullable=False),
    )

    op.create_table(
        "tenders",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("external_ref", sa.Text(), nullable=False),
        sa.Column("source_portal", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("buyer_name", sa.Text(), nullable=False),
        sa.Column("buyer_country", sa.Text(), nullable=False),
        sa.Column("sector_code", sa.Text(), nullable=False),
        sa.Column("current_version_id", UUID(as_uuid=True), nullable=True),
        sa.Column("status", sa.Text(), nullable=False, server_default="DRAFT"),
        sa.Column("is_simulated_seed", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("seed_badge", sa.Text(), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("tenant_id", "external_ref", name="uq_tenders_tenant_external_ref"),
    )

    op.create_table(
        "tender_versions",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("change_type", sa.Text(), nullable=False),
        sa.Column("closing_at_utc", sa.DateTime(timezone=True), nullable=True),
        sa.Column("buyer_timezone", sa.Text(), nullable=True),
        sa.Column("closing_time_published", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("timezone_published", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("enquiry_deadline_utc", sa.DateTime(timezone=True), nullable=True),
        sa.Column("bid_validity_days", sa.Integer(), nullable=False, server_default="120"),
        sa.Column("deadline_status", sa.Text(), nullable=False, server_default="ACTIVE"),
        sa.Column("official_source_url", sa.Text(), nullable=False),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("tender_id", "version_number", name="uq_tender_versions_num"),
    )

    op.create_table(
        "tender_documents",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_version_id", UUID(as_uuid=True), sa.ForeignKey("tender_versions.id"), nullable=False),
        sa.Column("filename", sa.Text(), nullable=False),
        sa.Column("doc_kind", sa.Text(), nullable=False),
        sa.Column("sha256_hash", sa.Text(), nullable=False),
        sa.Column("is_restricted", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("storage_uri", sa.Text(), nullable=False),
    )

    op.create_table(
        "tender_clauses",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_version_id", UUID(as_uuid=True), sa.ForeignKey("tender_versions.id"), nullable=False),
        sa.Column("clause_ref", sa.Text(), nullable=False),
        sa.Column("page_number", sa.Integer(), nullable=False),
        sa.Column("category", sa.Text(), nullable=False),
        sa.Column("requirement_text", sa.Text(), nullable=False),
        sa.Column("verbatim_quote", sa.Text(), nullable=False),
        sa.Column("verification_status", sa.Text(), nullable=False, server_default="NEEDS_REVIEW"),
        sa.Column("ai_disclosure", sa.Text(), nullable=False, server_default="AI SYSTEM — NOT A HUMAN"),
        sa.Column("embedding", Vector(768), nullable=True),
    )

    op.create_table(
        "boq_items",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_version_id", UUID(as_uuid=True), sa.ForeignKey("tender_versions.id"), nullable=False),
        sa.Column("item_code", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("quantity", sa.Numeric(18, 4), nullable=False),
        sa.Column("unit_of_measure", sa.Text(), nullable=False),
        sa.Column("hs_code", sa.Text(), nullable=True),
        sa.Column("cpv_code", sa.Text(), nullable=True),
        sa.Column("required_certs_json", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("match_status", sa.Text(), nullable=False, server_default="NEEDS_REVIEW"),
    )

    op.create_table(
        "suppliers",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("legal_name", sa.Text(), nullable=False),
        sa.Column("supplier_role", sa.Text(), nullable=False),
        sa.Column("origin_country", sa.Text(), nullable=False),
        sa.Column(
            "sanctions_screening_status",
            sa.Text(),
            nullable=False,
            server_default="NEEDS_REVIEW",
        ),
        sa.Column("sanctions_checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sanctions_source", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "sanctions_screening_status IN ('NEEDS_REVIEW', 'CLEAR', 'FLAGGED', 'BLOCKED')",
            name="ck_suppliers_sanctions_status",
        ),
    )

    op.create_table(
        "supplier_certificates",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("supplier_id", UUID(as_uuid=True), sa.ForeignKey("suppliers.id"), nullable=False),
        sa.Column("cert_code", sa.Text(), nullable=False),
        sa.Column("cert_scope", sa.Text(), nullable=False),
        sa.Column("issued_at", sa.Date(), nullable=False),
        sa.Column("expires_at", sa.Date(), nullable=False),
        sa.Column("verification_status", sa.Text(), nullable=False, server_default="VERIFIED"),
    )

    op.create_table(
        "supplier_evaluations",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("boq_item_id", UUID(as_uuid=True), sa.ForeignKey("boq_items.id"), nullable=False),
        sa.Column("supplier_id", UUID(as_uuid=True), sa.ForeignKey("suppliers.id"), nullable=False),
        sa.Column("tender_version_id", UUID(as_uuid=True), sa.ForeignKey("tender_versions.id"), nullable=False),
        sa.Column("compliance_status", sa.Text(), nullable=False),
        sa.Column("gap_reasons_json", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
    )

    op.create_table(
        "local_partners",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("legal_name", sa.Text(), nullable=False),
        sa.Column("country", sa.Text(), nullable=False),
        sa.Column("active_registration", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "sanctions_screening_status",
            sa.Text(),
            nullable=False,
            server_default="NEEDS_REVIEW",
        ),
        sa.Column("sanctions_checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sanctions_source", sa.Text(), nullable=True),
        sa.Column("has_required_license", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("tax_clearance_expires_at", sa.Date(), nullable=False),
        sa.CheckConstraint(
            "sanctions_screening_status IN ('NEEDS_REVIEW', 'CLEAR', 'FLAGGED', 'BLOCKED')",
            name="ck_local_partners_sanctions_status",
        ),
    )

    op.create_table(
        "partner_evaluations",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("partner_id", UUID(as_uuid=True), sa.ForeignKey("local_partners.id"), nullable=False),
        sa.Column("tender_version_id", UUID(as_uuid=True), sa.ForeignKey("tender_versions.id"), nullable=False),
        sa.Column("eligible", sa.Boolean(), nullable=False),
        sa.Column("weighted_score", sa.Numeric(18, 4), nullable=True),
        sa.Column("covers_json", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("missing_gaps_json", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
    )

    op.create_table(
        "landed_cost_quotes",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("supplier_evaluation_id", UUID(as_uuid=True), sa.ForeignKey("supplier_evaluations.id"), nullable=False),
        sa.Column("incoterm", sa.Text(), nullable=False),
        sa.Column("currency", sa.Text(), nullable=False, server_default="EUR"),
        sa.Column("pricing_basis", sa.Text(), nullable=False),
        sa.Column("goods_value", sa.Numeric(18, 4), nullable=False),
        sa.Column("freight_cost", sa.Numeric(18, 4), nullable=False),
        sa.Column("insurance_cost", sa.Numeric(18, 4), nullable=False),
        sa.Column("customs_duty", sa.Numeric(18, 4), nullable=False),
        sa.Column("handling_inland_cost", sa.Numeric(18, 4), nullable=False),
        sa.Column("bank_guarantee_fee", sa.Numeric(18, 4), nullable=False, server_default="0.0000"),
        sa.Column("total_landed_cost", sa.Numeric(18, 4), nullable=False),
        sa.Column("transit_days", sa.Integer(), nullable=False),
        sa.Column("duty_exempt", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
    )

    op.create_table(
        "bid_sections",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("section_key", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="DRAFT"),
        sa.Column("approved_tender_version_id", UUID(as_uuid=True), nullable=True),
        sa.Column("assigned_reviewer_id", UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("missing_items_json", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.UniqueConstraint("tender_id", "section_key", name="uq_bid_sections_tender_key"),
    )

    op.create_table(
        "bid_enquiries",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("clause_id", UUID(as_uuid=True), sa.ForeignKey("tender_clauses.id"), nullable=False),
        sa.Column("draft_question", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="DRAFT"),
        sa.Column("official_reply", sa.Text(), nullable=True),
    )

    op.create_table(
        "approval_records",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("bid_section_id", UUID(as_uuid=True), sa.ForeignKey("bid_sections.id"), nullable=False),
        sa.Column("tender_version_id", UUID(as_uuid=True), sa.ForeignKey("tender_versions.id"), nullable=False),
        sa.Column("reviewer_id", UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("decision", sa.Text(), nullable=False),
        sa.Column("rationale", sa.Text(), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "audit_log",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=True),
        sa.Column("actor_id", UUID(as_uuid=True), nullable=False),
        sa.Column("action", sa.Text(), nullable=False),
        sa.Column("entity_type", sa.Text(), nullable=False),
        sa.Column("entity_id", UUID(as_uuid=True), nullable=False),
        sa.Column("payload_json", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("prev_hash", sa.Text(), nullable=False),
        sa.Column("record_hash", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "outbox_events",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=True),
        sa.Column("event_type", sa.Text(), nullable=False),
        sa.Column("payload_json", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("status", sa.Text(), nullable=False, server_default="PENDING"),
        sa.Column("scheduled_for_utc", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "hs_tariff_catalog",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("hs_code", sa.Text(), nullable=False, unique=True),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("default_cpv", sa.Text(), nullable=True),
        sa.Column("embedding", Vector(768), nullable=True),
    )


def downgrade() -> None:
    for table in [
        "hs_tariff_catalog",
        "outbox_events",
        "audit_log",
        "approval_records",
        "bid_enquiries",
        "bid_sections",
        "landed_cost_quotes",
        "partner_evaluations",
        "local_partners",
        "supplier_evaluations",
        "supplier_certificates",
        "suppliers",
        "boq_items",
        "tender_clauses",
        "tender_documents",
        "tender_versions",
        "tenders",
        "users",
        "tenants",
    ]:
        op.drop_table(table)
