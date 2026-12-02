"""Analytics endpoints against live cyrkil-postgres (migration 0006 seed) via DuckDB READ_ONLY attach."""

from decimal import Decimal

import duckdb
from fastapi.testclient import TestClient
import pytest

from app.engine import get_cursor
from app.main import app
from app.service import AWARD_REASONS_NOT_PUBLISHED

client = TestClient(app)


def _total(rows: list[dict], field: str) -> Decimal:
    return sum((Decimal(r[field]) for r in rows), Decimal("0"))


def test_demand_separates_requested_from_awarded_with_scope_and_period() -> None:
    body = client.get("/analytics/demand").json()
    assert body["data_scope"]["seed_badge"] == "SIMULATED TRIAL SEED"
    assert "NOT total market volume" in body["data_scope"]["disclaimer"]
    assert body["period_covered"] == {"from": "2023-02-14", "to": "2025-09-15", "basis": "notice_published_on"}
    assert set(body["breakdowns"]) == {"buyer", "country", "season", "code"}
    for rows in body["breakdowns"].values():
        assert _total(rows, "quantity_requested_in_tenders") == Decimal("317")
        assert _total(rows, "quantity_proven_awarded") == Decimal("277")
    nl = next(r for r in body["breakdowns"]["country"] if r["group_key"] == "NL")
    # One NL notice has no published award: its demand must not leak into proven awards.
    assert (nl["quantity_requested_in_tenders"], nl["quantity_proven_awarded"]) == ("38.0000", "22.0000")
    assert (nl["tender_notices"], nl["awards_with_published_quantity"]) == (2, 1)


def test_awards_keep_official_reasons_apart_from_inference() -> None:
    body = client.get("/analytics/awards").json()
    awards = {a["notice_ref"]: a for a in body["awards"]}
    assert len(awards) == 14
    official = awards["SIM-AWD-2023-0001"]
    assert official["official_reasons_published"] is True
    assert official["analytical_inference"] is None
    assert (official["awarded_value"], official["currency"]) == ("1912500.0000", "EUR")

    unpublished = awards["SIM-AWD-2025-0014"]
    assert unpublished["official_award_reason"] == AWARD_REASONS_NOT_PUBLISHED
    inference = unpublished["analytical_inference"]
    assert inference["is_official"] is False
    assert "Not confirmed by the buyer" in inference["statement"]
    assert inference["evidence_basis"][0].startswith("SIM-AWD-2025-0014: awarded_value 2736000.0000 EUR")

    no_award = awards["SIM-AWD-2024-0006"]
    assert no_award["official_award_reason"] == AWARD_REASONS_NOT_PUBLISHED
    assert no_award["analytical_inference"] is None and no_award["winner_name"] is None

    top = body["competitors"][0]
    assert (top["winner_name"], top["wins"]) == ("AquaCore Pumps S.p.A.", 4)
    assert top["awarded_value_by_currency"] == {"EUR": "7378500.0000"}


def test_postgres_attach_is_read_only() -> None:
    with get_cursor() as cur, pytest.raises(duckdb.Error):
        cur.execute("DELETE FROM pg.public.market_award_records")
