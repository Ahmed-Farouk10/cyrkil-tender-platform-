"""Tender notice monitoring (status, refresh queue, linked awards) and one buyer per name + country.

Revision ID: 0010_tender_monitoring
Revises: 0009_user_credentials

RLS decisions:
- The refresher serves every tenant, so tenders_due_for_refresh() is a SECURITY DEFINER function returning
  (id, tenant_id, source_portal, external_ref) only, with the owner-only SELECT policy of 0008.
- market_award_records was a global table. A row linked to a tender is tenant data: it is visible and
  writable only under that tenant's context. Unlinked (seed) rows stay public for analytics.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0010_tender_monitoring"
down_revision = "0009_user_credentials"
branch_labels = None
depends_on = None

# Frozen copy of PLACEHOLDER_BUYER_NAMES in app.modules.tenders.repository (migrations must not import app code).
_PLACEHOLDER_BUYER_NAMES = frozenset(
    {"eu public contracting authority", "acheteur public (france)", "world bank project authority", "u.s. federal agency"}
)

_OWN_TENDER = (
    "EXISTS (SELECT 1 FROM public.tenders t WHERE t.id = market_award_records.tender_id "
    "AND t.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)"
)


def merge_duplicate_buyers(bind: sa.engine.Connection) -> None:
    """Keep one buyer per (tenant, normalized legal_name, country), preferring one with a VAT/SIRET."""
    rows = bind.execute(
        sa.text(
            "SELECT id, tenant_id, legal_name, country_code FROM buyers "
            "ORDER BY (vat_or_siret IS NULL), canonical_buyer_id"
        )
    ).all()
    keepers: dict[tuple[object, str, str], object] = {}
    for buyer_id, tenant_id, legal_name, country_code in rows:
        # Same normalization as app.modules.tenders.repository.normalize_buyer_name.
        name = " ".join(legal_name.split()).casefold()
        if name in _PLACEHOLDER_BUYER_NAMES:
            continue  # stand-in names identify nobody; never merge them
        key = (tenant_id, name, country_code.strip().upper())
        keeper = keepers.setdefault(key, buyer_id)
        if keeper != buyer_id:
            bind.execute(
                sa.text("UPDATE tenders SET buyer_id = :keeper WHERE buyer_id = :duplicate"),
                {"keeper": keeper, "duplicate": buyer_id},
            )
            bind.execute(sa.text("DELETE FROM buyers WHERE id = :duplicate"), {"duplicate": buyer_id})


def upgrade() -> None:
    op.add_column("tenders", sa.Column("notice_status", sa.Text(), nullable=False, server_default="OPEN"))
    op.create_check_constraint(
        "ck_tenders_notice_status", "tenders", "notice_status IN ('OPEN', 'CANCELLED', 'AWARDED', 'CLOSED')"
    )
    op.add_column("tenders", sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True))
    # Failed lookups rotate to the back of the queue without claiming the notice was checked.
    op.add_column("tenders", sa.Column("last_refresh_attempt_at", sa.DateTime(timezone=True), nullable=True))

    op.add_column(
        "market_award_records",
        sa.Column("tender_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenders.id"), nullable=True),
    )
    # A real award notice publishes no requested quantity and the observation carries no publication date.
    op.alter_column("market_award_records", "quantity_requested", nullable=True)
    op.alter_column("market_award_records", "notice_published_on", nullable=True)
    op.create_check_constraint(
        "ck_market_award_register_complete",
        "market_award_records",
        "tender_id IS NOT NULL OR (quantity_requested IS NOT NULL AND notice_published_on IS NOT NULL)",
    )
    # Two tenants may follow the same procedure, so notice_ref stays unique only in the public register.
    op.drop_constraint("market_award_records_notice_ref_key", "market_award_records", type_="unique")
    op.execute(
        "CREATE UNIQUE INDEX uq_market_award_public_notice ON market_award_records (notice_ref) WHERE tender_id IS NULL"
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_market_award_tender ON market_award_records (tender_id) WHERE tender_id IS NOT NULL"
    )
    op.execute("GRANT SELECT, INSERT, UPDATE ON market_award_records TO cyrkil_app")
    op.execute("ALTER TABLE market_award_records ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE market_award_records FORCE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY market_award_public ON market_award_records FOR SELECT USING (tender_id IS NULL)")
    op.execute(
        f"CREATE POLICY market_award_tenant ON market_award_records TO cyrkil_app "
        f"USING ({_OWN_TENDER}) WITH CHECK ({_OWN_TENDER})"
    )

    # FORCE RLS binds a non-superuser owner (e.g. on Neon); lift it for this transaction's backfill.
    for table in ("buyers", "tenders"):
        op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
    merge_duplicate_buyers(op.get_bind())
    for table in ("buyers", "tenders"):
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")

    op.execute("CREATE POLICY tender_refresh_scan ON tenders FOR SELECT TO CURRENT_USER USING (true)")
    op.execute(
        """
        CREATE FUNCTION public.tenders_due_for_refresh(p_limit integer)
        RETURNS TABLE (id uuid, tenant_id uuid, source_portal text, external_ref text)
        LANGUAGE sql STABLE SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
        AS $$
            SELECT t.id, t.tenant_id, t.source_portal::text, t.external_ref::text FROM public.tenders t
            WHERE NOT t.is_simulated_seed AND t.notice_status IN ('OPEN')
            ORDER BY GREATEST(t.last_checked_at, t.last_refresh_attempt_at) NULLS FIRST, t.id
            LIMIT LEAST(p_limit, 50)
        $$
        """
    )
    op.execute("REVOKE ALL ON FUNCTION public.tenders_due_for_refresh(integer) FROM PUBLIC")
    op.execute("GRANT EXECUTE ON FUNCTION public.tenders_due_for_refresh(integer) TO cyrkil_app")


def downgrade() -> None:
    """Merged buyers are not split again."""
    op.execute("DROP FUNCTION public.tenders_due_for_refresh(integer)")
    op.execute("DROP POLICY tender_refresh_scan ON tenders")
    op.execute("DROP POLICY market_award_tenant ON market_award_records")
    op.execute("DROP POLICY market_award_public ON market_award_records")
    op.execute("ALTER TABLE market_award_records NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE market_award_records DISABLE ROW LEVEL SECURITY")
    op.execute("DELETE FROM market_award_records WHERE tender_id IS NOT NULL")
    op.execute("REVOKE SELECT, INSERT, UPDATE ON market_award_records FROM cyrkil_app")
    op.execute("DROP INDEX uq_market_award_tender")
    op.execute("DROP INDEX uq_market_award_public_notice")
    op.create_unique_constraint("market_award_records_notice_ref_key", "market_award_records", ["notice_ref"])
    op.drop_constraint("ck_market_award_register_complete", "market_award_records")
    op.alter_column("market_award_records", "notice_published_on", nullable=False)
    op.alter_column("market_award_records", "quantity_requested", nullable=False)
    op.drop_column("market_award_records", "tender_id")
    op.drop_constraint("ck_tenders_notice_status", "tenders")
    for column in ("last_refresh_attempt_at", "last_checked_at", "notice_status"):
        op.drop_column("tenders", column)
