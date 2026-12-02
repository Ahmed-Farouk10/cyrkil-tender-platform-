"""Repository: read-only DuckDB SQL over the attached Postgres market award register."""

from typing import Any

import duckdb

# Global public reference data (no tenant_id): deliberately not tenant-scoped.
TABLE = "pg.public.market_award_records"

SEASON_EXPR = (
    "CASE WHEN month(notice_published_on) IN (12, 1, 2) THEN 'Winter (DJF)' "
    "WHEN month(notice_published_on) IN (3, 4, 5) THEN 'Spring (MAM)' "
    "WHEN month(notice_published_on) IN (6, 7, 8) THEN 'Summer (JJA)' "
    "ELSE 'Autumn (SON)' END"
)

# Whitelisted group expressions: never interpolate user input into SQL.
DEMAND_DIMENSIONS: dict[str, str] = {
    "buyer": "buyer_name || ' (' || buyer_country || ')'",
    "country": "buyer_country",
    "season": SEASON_EXPR,
    "code": "'CPV ' || cpv_code || ' / HS ' || coalesce(hs_code, 'n/a')",
}


def _rows(cur: duckdb.DuckDBPyConnection, sql: str) -> list[dict[str, Any]]:
    cur.execute(sql)
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r, strict=True)) for r in cur.fetchall()]


def fetch_scope(cur: duckdb.DuckDBPyConnection) -> dict[str, Any]:
    return _rows(
        cur,
        f"""
        SELECT count(*) AS record_count,
               min(notice_published_on) AS period_from,
               max(notice_published_on) AS period_to,
               bool_and(is_simulated_seed) AS all_simulated,
               list(DISTINCT seed_badge ORDER BY seed_badge) FILTER (WHERE seed_badge IS NOT NULL) AS seed_badges,
               list(DISTINCT source_dataset ORDER BY source_dataset) AS source_datasets,
               list(DISTINCT buyer_country ORDER BY buyer_country) AS buyer_countries,
               list(DISTINCT cpv_code ORDER BY cpv_code) AS cpv_codes,
               list(DISTINCT hs_code ORDER BY hs_code) FILTER (WHERE hs_code IS NOT NULL) AS hs_codes
        FROM {TABLE}
        """,
    )[0]


def fetch_demand(cur: duckdb.DuckDBPyConnection, dimension: str) -> list[dict[str, Any]]:
    expr = DEMAND_DIMENSIONS[dimension]
    return _rows(
        cur,
        f"""
        SELECT {expr} AS group_key,
               quantity_unit,
               count(*) AS tender_notices,
               sum(quantity_requested) AS quantity_requested_in_tenders,
               count(*) FILTER (WHERE award_status = 'AWARDED' AND quantity_awarded IS NOT NULL)
                   AS awards_with_published_quantity,
               coalesce(sum(quantity_awarded) FILTER (WHERE award_status = 'AWARDED'), 0)
                   AS quantity_proven_awarded
        FROM {TABLE}
        GROUP BY ALL
        ORDER BY group_key, quantity_unit
        """,
    )


def fetch_awards(cur: duckdb.DuckDBPyConnection) -> list[dict[str, Any]]:
    return _rows(
        cur,
        f"""
        SELECT notice_ref, buyer_name, buyer_country, cpv_code, hs_code, title,
               notice_published_on, awarded_on, award_status, quantity_requested, quantity_awarded,
               quantity_unit, winner_name, winner_country, awarded_value, currency, bidders_count,
               official_award_reason, official_exclusion_reasons, is_simulated_seed, seed_badge
        FROM {TABLE}
        ORDER BY notice_published_on DESC, notice_ref
        """,
    )
