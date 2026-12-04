"""Company dossier: organisations (own, supplier, partner, buyer, competitor), their facts with provenance, and confirmed bid outcomes.

Revision ID: 0027_company_dossier
Revises: 0026_bid_package

Each new table is a tenant table with the tenant_isolation policy and grants copied from 0026's _tenant_policy helper.
organisations rows link to suppliers, local_partners and buyers and never copy their columns. organisation_facts is
append-mostly: the only update is a second user's confirmation, which the CHECK constraints below make impossible to
do as the person who recorded the fact. bid_outcomes is one row per tender, changed in place when a person changes it.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0027_company_dossier"
down_revision = "0026_bid_package"
branch_labels = None
depends_on = None

_ORGANISATION_KINDS = "('OWN', 'SUPPLIER', 'PARTNER', 'BUYER', 'COMPETITOR')"
_FACT_KINDS = (
    "('LEGAL_NAME', 'LEI', 'REGISTRY_NUMBER', 'COUNTRY', 'ADDRESS', 'ENTITY_STATUS', 'REGISTRATION_STATUS', "
    "'RENEWAL_DATE', 'CERTIFICATE', 'PAST_AWARD', 'CAPACITY', 'DOCUMENT', 'OTHER')"
)
_FACT_SOURCES = "('GLEIF', 'UPLOAD', 'CYRKIL', 'ENTERED')"
_FACT_STATUSES = "('VERIFIED', 'NEEDS_REVIEW')"
_OUTCOMES = "('WON', 'LOST', 'NO_AWARD')"


def _tenant_policy(table: str, grants: str) -> None:
    op.execute(f"GRANT {grants} ON {table} TO cyrkil_app")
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


def upgrade() -> None:
    op.create_table(
        "organisations",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("display_name", sa.Text(), nullable=True),
        sa.Column("country", sa.CHAR(2), nullable=True),
        sa.Column("lei", sa.Text(), nullable=True),
        sa.Column("supplier_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("suppliers.id"), nullable=True),
        sa.Column("partner_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("local_partners.id"), nullable=True),
        sa.Column("buyer_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("buyers.id"), nullable=True),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint(f"kind IN {_ORGANISATION_KINDS}", name="ck_organisations_kind"),
        sa.CheckConstraint(
            "display_name IS NULL OR length(btrim(display_name)) > 0", name="ck_organisations_display_name"
        ),
        sa.CheckConstraint(
            "display_name IS NOT NULL OR supplier_id IS NOT NULL OR partner_id IS NOT NULL OR buyer_id IS NOT NULL",
            name="ck_organisations_has_name",
        ),
        sa.CheckConstraint("lei IS NULL OR lei ~ '^[A-Z0-9]{20}$'", name="ck_organisations_lei"),
        sa.CheckConstraint("(kind = 'SUPPLIER') = (supplier_id IS NOT NULL)", name="ck_organisations_supplier_link"),
        sa.CheckConstraint("(kind = 'PARTNER') = (partner_id IS NOT NULL)", name="ck_organisations_partner_link"),
        sa.CheckConstraint("(kind = 'BUYER') = (buyer_id IS NOT NULL)", name="ck_organisations_buyer_link"),
    )
    op.create_index(
        "uq_organisations_own",
        "organisations",
        ["tenant_id"],
        unique=True,
        postgresql_where=sa.text("kind = 'OWN'"),
    )
    for column in ("supplier_id", "partner_id", "buyer_id"):
        op.create_index(
            f"uq_organisations_{column}",
            "organisations",
            ["tenant_id", column],
            unique=True,
            postgresql_where=sa.text(f"{column} IS NOT NULL"),
        )
    _tenant_policy("organisations", "SELECT, INSERT, UPDATE")

    op.create_table(
        "organisation_facts",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column(
            "organisation_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("organisations.id"), nullable=False
        ),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("value", sa.Text(), nullable=False),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("source_ref", sa.Text(), nullable=True),
        sa.Column("source_url", sa.Text(), nullable=True),
        sa.Column("checked_on", sa.Date(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("recorded_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        # Set by a second user, when a person's entry is confirmed. Never the recorder.
        sa.Column("confirmed_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(f"kind IN {_FACT_KINDS}", name="ck_organisation_facts_kind"),
        sa.CheckConstraint(f"source IN {_FACT_SOURCES}", name="ck_organisation_facts_source"),
        sa.CheckConstraint(f"status IN {_FACT_STATUSES}", name="ck_organisation_facts_status"),
        sa.CheckConstraint("length(btrim(value)) > 0", name="ck_organisation_facts_value"),
        sa.CheckConstraint("source <> 'GLEIF' OR source_url IS NOT NULL", name="ck_organisation_facts_gleif_url"),
        sa.CheckConstraint(
            "source <> 'UPLOAD' OR source_ref IS NOT NULL", name="ck_organisation_facts_upload_ref"
        ),
        sa.CheckConstraint(
            "status <> 'VERIFIED' OR source = 'GLEIF' OR confirmed_by IS NOT NULL",
            name="ck_organisation_facts_verified_needs_second_user",
        ),
        sa.CheckConstraint(
            "confirmed_by IS NULL OR confirmed_by <> recorded_by", name="ck_organisation_facts_not_self_confirmed"
        ),
    )
    op.create_index(
        "ix_organisation_facts_org", "organisation_facts", ["tenant_id", "organisation_id", "kind"]
    )
    _tenant_policy("organisation_facts", "SELECT, INSERT, UPDATE")

    op.create_table(
        "bid_outcomes",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=False),
        sa.Column("outcome", sa.Text(), nullable=False),
        sa.Column(
            "award_record_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("market_award_records.id"), nullable=True
        ),
        sa.Column("suggested", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("confirmed_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(f"outcome IN {_OUTCOMES}", name="ck_bid_outcomes_outcome"),
        sa.UniqueConstraint("tender_id", name="uq_bid_outcomes_tender"),
    )
    _tenant_policy("bid_outcomes", "SELECT, INSERT, UPDATE")


def downgrade() -> None:
    op.drop_table("bid_outcomes")
    op.drop_table("organisation_facts")
    op.drop_table("organisations")
