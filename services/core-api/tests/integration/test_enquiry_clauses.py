"""Integration tests for GET /api/v1/tenders/{tender_id}/clauses and /enquiries."""

from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app
from app.seed.trial_seed import TENDER_SEED_ID
from tests.integration.test_session3_e2e import _headers, clean_trial_baseline  # noqa: F401


def test_list_tender_clauses_returns_active_version_clauses() -> None:
    with TestClient(app) as client:
        resp = client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/clauses", headers=_headers())
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["tender_id"] == str(TENDER_SEED_ID)
        assert body["total"] == len(body["items"])
        assert body["total"] >= 1
        first = body["items"][0]
        assert set(first) >= {
            "id",
            "clause_ref",
            "page",
            "category",
            "requirement_text",
            "verification_status",
        }
        assert isinstance(first["page"], int) and first["page"] >= 1

        not_found = client.get(f"/api/v1/tenders/{uuid4()}/clauses", headers=_headers())
        assert not_found.status_code == 404


def test_list_enquiries_returns_saved_drafts() -> None:
    with TestClient(app) as client:
        clauses_resp = client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/clauses", headers=_headers())
        assert clauses_resp.status_code == 200, clauses_resp.text
        clause_id = clauses_resp.json()["items"][0]["id"]

        question = f"Clarification test {uuid4()}"
        create_resp = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/enquiries",
            headers={**_headers(), "Idempotency-Key": f"test-enq-{uuid4()}"},
            json={"clause_id": clause_id, "draft_question": question},
        )
        assert create_resp.status_code == 201, create_resp.text
        created_id = create_resp.json()["id"]

        list_resp = client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/enquiries", headers=_headers())
        assert list_resp.status_code == 200, list_resp.text
        body = list_resp.json()
        assert body["tender_id"] == str(TENDER_SEED_ID)
        assert body["total"] == len(body["items"])
        match = next((item for item in body["items"] if item["id"] == created_id), None)
        assert match is not None
        assert match["clause_id"] == clause_id
        assert match["draft_question"] == question
        assert match["requires_human_approval"] is True
        assert match["auto_submitted"] is False
        assert match["ai_disclosure"] == "AI SYSTEM — NOT A HUMAN"

        not_found = client.get(f"/api/v1/tenders/{uuid4()}/enquiries", headers=_headers())
        assert not_found.status_code == 404
