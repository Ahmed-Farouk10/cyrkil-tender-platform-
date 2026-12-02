"""Global market award register (SIMULATED TRIAL SEED) for Phase B DuckDB analytics.

Public award-notice data is not tenant-owned, so this table has no tenant_id/RLS;
cyrkil_readonly gets SELECT only, and analytics-duckdb attaches it READ_ONLY.

Revision ID: 0006_market_award_records
Revises: 0005_audit_truncate_guard
Create Date: 2026-12-02
"""

from alembic import op
import sqlalchemy as sa

revision = "0006_market_award_records"
down_revision = "0005_audit_truncate_guard"
branch_labels = None
depends_on = None

SOURCE_DATASET = "SIMULATED TRIAL SEED — synthetic records modelled on TED contract-award notice fields"

# (ref, buyer, country, cpv, hs, title, published, awarded_on, qty_req, qty_awd, status,
#  winner, winner_country, value, currency, bidders, official_award_reason, official_exclusion_reasons)
SEED_ROWS = [
    ("SIM-AWD-2023-0001", "Régie des Eaux Métropolitaine", "FR", "42122220-8", "8413.70",
     "Submersible sewage pumping units 55 kW (Lot 1)", "2023-02-14", "2023-05-22", 30, 30, "AWARDED",
     "AquaCore Pumps S.p.A.", "IT", "1912500.0000", "EUR", 4,
     "Most economically advantageous tender: price 60%, technical value 30%, after-sales 10%; highest weighted score 87.4/100.",
     "One tender rejected: ISO 9001 certificate expired before the submission deadline."),
    ("SIM-AWD-2023-0002", "Syndicat Intercommunal d'Assainissement Val-de-Marne", "FR", "42122220-8", "8413.70",
     "Dry-pit sewage pumps 75 kW", "2023-04-03", "2023-07-11", 12, 12, "AWARDED",
     "HydroForge Manufacturing GmbH", "DE", "846000.0000", "EUR", 3, None, None),
    ("SIM-AWD-2023-0003", "Stadtentwässerung Rheintal AöR", "DE", "42122220-8", "8413.70",
     "Sewage pumping stations — submersible units 45 kW", "2023-09-18", "2023-12-04", 20, 18, "AWARDED",
     "Nordflow Pumpen AG", "DE", "1098000.0000", "EUR", 5,
     "Lowest price among compliant tenders (price-only award criterion).",
     "Two tenders excluded: missing ATEX Zone 1 declaration of conformity."),
    ("SIM-AWD-2024-0004", "Consorzio Idrico Padano", "IT", "42122220-8", "8413.70",
     "Submersible sewage pumps 75 kW, IE3 motors", "2024-01-22", "2024-04-30", 24, 24, "AWARDED",
     "AquaCore Pumps S.p.A.", "IT", "1680000.0000", "EUR", 4, None, None),
    ("SIM-AWD-2024-0005", "Aguas del Levante EMP", "ES", "42122220-8", "8413.70",
     "Submersible wastewater pumps 37 kW", "2024-03-11", "2024-06-17", 40, 40, "AWARDED",
     "Iberbomba S.L.", "ES", "1520000.0000", "EUR", 6,
     "Most economically advantageous tender: price 50%, motor energy efficiency class 30%, delivery lead time 20%.",
     None),
    ("SIM-AWD-2024-0006", "Waterschap Delta Noord", "NL", "42122220-8", "8413.70",
     "Dry-pit sewage pumps 90 kW", "2024-06-05", None, 16, None, "NO_AWARD_PUBLISHED",
     None, None, None, None, None, None, None),
    ("SIM-AWD-2024-0007", "Régie des Eaux Métropolitaine", "FR", "31110000-0", "8501.52",
     "IE4 replacement motors 75 kW for pumping stations", "2024-07-15", "2024-10-02", 25, 25, "AWARDED",
     "Pompes Rhône-Alpes SAS", "FR", "512500.0000", "EUR", 3,
     "Pass/fail technical compliance with IEC 60034-30-1 IE4, then lowest price.",
     "One tender excluded: motors certified IE3 only."),
    ("SIM-AWD-2024-0008", "Intercommunale d'Épuration Meuse-Sambre", "BE", "42122220-8", "8413.70",
     "Submersible sewage pumps 55 kW", "2024-09-09", "2024-12-16", 18, 18, "AWARDED",
     "HydroForge Manufacturing GmbH", "DE", "1107000.0000", "EUR", 4, None, None),
    ("SIM-AWD-2024-0009", "Stadtentwässerung Rheintal AöR", "DE", "31110000-0", "8501.52",
     "IE4 motors 110 kW", "2024-11-04", "2025-01-27", 10, 10, "AWARDED",
     "Nordflow Pumpen AG", "DE", "298000.0000", "EUR", 2, None, None),
    ("SIM-AWD-2025-0010", "Syndicat Intercommunal d'Assainissement Val-de-Marne", "FR", "42122220-8", "8413.70",
     "Submersible sewage pumps 75 kW with IE4 motors", "2025-01-20", "2025-04-28", 14, 14, "AWARDED",
     "AquaCore Pumps S.p.A.", "IT", "1050000.0000", "EUR", 3,
     "Most economically advantageous tender: price 55%, IE4 efficiency evidence 25%, lifecycle cost 20%.",
     "One tender rejected: IE4 certificate not valid for the full bid validity period."),
    ("SIM-AWD-2025-0011", "Consorzio Idrico Padano", "IT", "42122220-8", "8413.70",
     "Dry-pit sewage pumps 75 kW", "2025-04-14", None, 20, None, "CANCELLED",
     None, None, None, None, 2, "Procedure cancelled by the buyer: budget not approved.", None),
    ("SIM-AWD-2025-0012", "Aguas del Levante EMP", "ES", "42122220-8", "8413.70",
     "Submersible wastewater pumps 45 kW", "2025-06-02", "2025-09-08", 30, 28, "AWARDED",
     "Iberbomba S.L.", "ES", "1092000.0000", "EUR", 5, None, None),
    ("SIM-AWD-2025-0013", "Waterschap Delta Noord", "NL", "42122220-8", "8413.70",
     "Submersible sewage pumps 75 kW", "2025-07-21", "2025-10-20", 22, 22, "AWARDED",
     "HydroForge Manufacturing GmbH", "DE", "1408000.0000", "EUR", 4,
     "Most economically advantageous tender: price 70%, service network within the Netherlands 30%.",
     None),
    ("SIM-AWD-2025-0014", "Régie des Eaux Métropolitaine", "FR", "42122220-8", "8413.70",
     "Sewage pumping units 75 kW — framework agreement", "2025-09-15", "2025-12-08", 36, 36, "AWARDED",
     "AquaCore Pumps S.p.A.", "IT", "2736000.0000", "EUR", 4, None, None),
]

COLUMNS = (
    "notice_ref, buyer_name, buyer_country, cpv_code, hs_code, title, notice_published_on, awarded_on, "
    "quantity_requested, quantity_awarded, award_status, winner_name, winner_country, awarded_value, "
    "currency, bidders_count, official_award_reason, official_exclusion_reasons"
)


def upgrade() -> None:
    op.create_table(
        "market_award_records",
        sa.Column("id", sa.dialects.postgresql.UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text("gen_random_uuid()")),
        sa.Column("notice_ref", sa.Text(), nullable=False, unique=True),
        sa.Column("buyer_name", sa.Text(), nullable=False),
        sa.Column("buyer_country", sa.CHAR(2), nullable=False),
        sa.Column("cpv_code", sa.Text(), nullable=False),
        sa.Column("hs_code", sa.Text(), nullable=True),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("notice_published_on", sa.Date(), nullable=False),
        sa.Column("awarded_on", sa.Date(), nullable=True),
        sa.Column("quantity_requested", sa.Numeric(18, 4), nullable=False),
        sa.Column("quantity_unit", sa.Text(), nullable=False, server_default="UNIT"),
        sa.Column("quantity_awarded", sa.Numeric(18, 4), nullable=True),
        sa.Column("award_status", sa.Text(), nullable=False),
        sa.Column("winner_name", sa.Text(), nullable=True),
        sa.Column("winner_country", sa.CHAR(2), nullable=True),
        sa.Column("awarded_value", sa.Numeric(18, 4), nullable=True),
        sa.Column("currency", sa.CHAR(3), nullable=True),
        sa.Column("bidders_count", sa.Integer(), nullable=True),
        sa.Column("official_award_reason", sa.Text(), nullable=True),
        sa.Column("official_exclusion_reasons", sa.Text(), nullable=True),
        sa.Column("is_simulated_seed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("seed_badge", sa.Text(), nullable=True),
        sa.Column("source_dataset", sa.Text(), nullable=False),
        sa.CheckConstraint(
            "award_status IN ('AWARDED', 'NO_AWARD_PUBLISHED', 'CANCELLED')", name="ck_market_award_status"
        ),
        sa.CheckConstraint(
            "award_status = 'AWARDED' OR quantity_awarded IS NULL", name="ck_market_award_qty_only_if_awarded"
        ),
    )
    op.execute("REVOKE ALL ON market_award_records FROM PUBLIC")
    op.execute("GRANT SELECT ON market_award_records TO cyrkil_readonly")

    placeholders = ", ".join(f":p{i}" for i in range(18))
    stmt = sa.text(
        f"INSERT INTO market_award_records ({COLUMNS}, is_simulated_seed, seed_badge, source_dataset) "
        f"VALUES ({placeholders}, true, 'SIMULATED TRIAL SEED', :src) "
        "ON CONFLICT (notice_ref) DO NOTHING"
    )
    bind = op.get_bind()
    for row in SEED_ROWS:
        params = {f"p{i}": v for i, v in enumerate(row)}
        params["src"] = SOURCE_DATASET
        bind.execute(stmt, params)


def downgrade() -> None:
    op.drop_table("market_award_records")
