"""Phase B Layer 09: /metrics exposure and governance counters against live cyrkil-postgres."""

from uuid import uuid4

from fastapi.testclient import TestClient
from prometheus_client import REGISTRY

from app.main import app
from app.seed.trial_seed import SECTION_TECH_ID, TENDER_SEED_ID, USER_CLAIRE_ID, USER_JEANLUC_ID
from tests.integration.test_session3_e2e import _headers, clean_trial_baseline  # noqa: F401  (fixture)


def _value(name: str) -> float:
    return REGISTRY.get_sample_value(name) or 0.0


def test_diff_before_addendum_is_tagged_not_ingested() -> None:
    with TestClient(app) as client:
        res = client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/diff?from_version=1&to_version=2", headers=_headers())
        assert res.status_code == 404
        assert res.json()["detail"]["code"] == "ADDENDUM_NOT_INGESTED"
        missing = client.get(f"/api/v1/tenders/{uuid4()}/diff", headers=_headers())
        assert missing.status_code == 404 and not isinstance(missing.json()["detail"], dict)


def test_governance_counters_and_latency_histogram_exposed() -> None:
    blocks = _value("cyrkil_export_lock_blocks_total")
    conflicts = _value("cyrkil_optimistic_lock_conflicts_total")
    diffs = _value("cyrkil_addendum_diff_duration_seconds_count")
    with TestClient(app) as client:
        export = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bids/export",
            headers=_headers(USER_JEANLUC_ID, f"m-exp-{uuid4()}"),
            json={"draft_preview": False},
        )
        assert export.json()["detail"]["code"] == "STALE_VERSION_APPROVAL_BLOCKED", export.text
        stale = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bid-sections/{SECTION_TECH_ID}/transition",
            headers=_headers(USER_CLAIRE_ID, f"m-lock-{uuid4()}"),
            json={"target_status": "BLOCKED", "expected_version": 999, "rationale": "stale"},
        )
        assert stale.json()["detail"]["code"] == "OPTIMISTIC_LOCK_CONFLICT", stale.text
        client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/diff", headers=_headers())
        body = client.get("/metrics").text

    assert _value("cyrkil_export_lock_blocks_total") == blocks + 1
    assert _value("cyrkil_optimistic_lock_conflicts_total") == conflicts + 1
    assert _value("cyrkil_addendum_diff_duration_seconds_count") == diffs + 1
    assert 'cyrkil_http_request_duration_seconds_bucket{le="0.5",method="POST",route="/api/v1/tenders/{tender_id}/bids/export",status="409"}' in body
