"""Sector / country / buyer / open_only filters and product search against the migrated trial database."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.seed.trial_seed import TENANT_CYRKIL_ID
from tests.integration.test_session3_e2e import clean_trial_baseline  # noqa: F401

HEADERS = {"X-Tenant-ID": str(TENANT_CYRKIL_ID)}
SEED_REF = "TED-2026-418920"


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(app) as c:
        yield c


def refs(client: TestClient, path: str, **params: str) -> set[str]:
    response = client.get(path, params=params, headers=HEADERS)
    assert response.status_code == 200, response.text
    return {item["external_ref"] for item in response.json()["items"]}


@pytest.mark.parametrize("path,base", [("/api/v1/tenders", {}), ("/api/v1/tenders/search", {"q": "all"})])
def test_list_and_search_filters(client: TestClient, path: str, base: dict[str, str]) -> None:
    seed = (client.get("/api/v1/tenders", headers=HEADERS, params={"limit": 100})).json()["items"]
    row = next(i for i in seed if i["external_ref"] == SEED_REF)

    assert SEED_REF in refs(client, path, **base, sector="industrial-machinery", limit="100")
    assert SEED_REF not in refs(client, path, **base, sector="fertilisers", limit="100")
    assert SEED_REF in refs(client, path, **base, country=f"ZZ,{row['buyer_country']}", limit="100")
    assert SEED_REF not in refs(client, path, **base, country="ZZ", limit="100")
    part = "  ".join(row["buyer_name"].upper().split()[:2])
    assert SEED_REF in refs(client, path, **base, buyer=part, limit="100")
    assert refs(client, path, **base, buyer="100%_nobody") == set()
    assert SEED_REF in refs(client, path, **base, open_only="true", limit="100")


def test_unknown_sector_is_rejected(client: TestClient) -> None:
    response = client.get("/api/v1/tenders", params={"sector": "nope"}, headers=HEADERS)
    assert response.status_code == 422


def test_product_search_by_hs_and_name(client: TestClient) -> None:
    by_hs = (client.get("/api/v1/tenders/product-search", params={"q": "8413.70"}, headers=HEADERS)).json()
    seed = next(t for t in by_hs["tenders"] if t["external_ref"] == SEED_REF)
    assert "HS" in seed["matched_on"] and by_hs["sector_id"] == "industrial-machinery"
    assert by_hs["suppliers"] and all(s["hs_codes"] for s in by_hs["suppliers"])

    by_name = (client.get("/api/v1/tenders/product-search", params={"q": "pump"}, headers=HEADERS)).json()
    assert SEED_REF in {t["external_ref"] for t in by_name["tenders"]}

    none = (client.get("/api/v1/tenders/product-search", params={"q": "31"}, headers=HEADERS)).json()
    assert none["suppliers"] == [] and none["sector_id"] == "fertilisers"
