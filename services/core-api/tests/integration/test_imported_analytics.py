"""Imported-data analytics endpoint: its figures reconcile with the tenders and awards it reports, against live cyrkil-postgres."""

from httpx import AsyncClient
import pytest

from app.seed.trial_seed import TENANT_CYRKIL_ID
from tests.integration.test_tender_monitoring import _import, baseline, client  # noqa: F401

URL = "/api/v1/analytics/imported"


@pytest.mark.asyncio
async def test_imported_analytics_reconciles_with_its_scope(client: AsyncClient) -> None:
    await _import(client)
    response = await client.get(URL, headers={"X-Tenant-ID": str(TENANT_CYRKIL_ID)})
    assert response.status_code == 200, response.text
    body = response.json()

    assert body["dataset"] == "IMPORTED"
    assert body["scope"]["tender_count"] >= 1
    assert sum(row["tender_count"] for row in body["demand_by_country"]) == body["scope"]["tender_count"]
    assert sum(row["tender_count"] for row in body["demand_by_month"]) + body["undated_tender_count"] == (
        body["scope"]["tender_count"]
    )
    assert set(body["scope"]) >= {"from", "to", "tender_count", "award_count", "sources"}
    # Decimals travel as strings, so compare them numerically.
    assert all(
        row["sample_size"] >= 1 and float(row["minimum"]) <= float(row["maximum"]) for row in body["quantity_ranges"]
    )
