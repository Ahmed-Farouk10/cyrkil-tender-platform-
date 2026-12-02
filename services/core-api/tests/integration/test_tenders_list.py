"""Integration tests for GET /api/v1/tenders deadline fields."""

from fastapi.testclient import TestClient

from app.main import app
from app.seed.trial_seed import TENDER_SEED_ID
from tests.integration.test_session3_e2e import _headers, clean_trial_baseline  # noqa: F401


def test_list_tenders_includes_active_version_deadline_fields() -> None:
    with TestClient(app) as client:
        resp = client.get("/api/v1/tenders", headers=_headers())
        assert resp.status_code == 200, resp.text
        items = resp.json()["items"]
        seed_item = next(
            (item for item in items if item["id"] == str(TENDER_SEED_ID)),
            None,
        )
        assert seed_item is not None
        assert seed_item["closing_at_utc"] is not None
        assert seed_item["closing_time_published"] is True
        assert seed_item["buyer_timezone"] == "Europe/Paris"
