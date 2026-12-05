"""Required documents cannot be cleared without an uploaded file whose content hash is verified (FUN-05, GOV-05, SEC-08)."""

from pathlib import Path
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app.config import settings
from app.main import app
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import SECTION_FIN_ID, TENDER_SEED_ID, USER_JEANLUC_ID
from tests.integration.evidence_helpers import install_local_store, upload_evidence
from tests.integration.test_session3_e2e import _headers

TENDER = f"/api/v1/tenders/{TENDER_SEED_ID}"


@pytest.fixture(autouse=True)
def v1_baseline(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    reset_trial_to_v1()
    store = install_local_store(monkeypatch, tmp_path)
    monkeypatch.setattr(settings, "rate_limit_rpm", 10_000)
    yield store
    reset_trial_to_v1()


def _approve(client: TestClient, evidence: list[str] | None = None, clear: bool = True):
    body: dict[str, object] = {
        "target_status": "APPROVED",
        "expected_version": 1,
        "rationale": "evidence test",
        "clear_missing_items": clear,
    }
    if evidence is not None:
        body["evidence_document_ids"] = evidence
    return client.post(
        f"{TENDER}/bid-sections/{SECTION_FIN_ID}/transition",
        headers=_headers(USER_JEANLUC_ID, f"evi-{uuid4()}"),
        json=body,
    )



def test_clearing_missing_documents_without_evidence_is_refused() -> None:
    # Fails on the unchanged code: the section is approved (200) and its missing freight quote is cleared with no file.
    with TestClient(app) as client:
        response = _approve(client)
    assert response.status_code == 422, response.text
    assert response.json()["detail"]["code"] == "EVIDENCE_REQUIRED"


def test_clearing_with_a_verified_upload_is_allowed_and_recorded() -> None:
    with TestClient(app) as client:
        document_id = upload_evidence(client)
        response = _approve(client, evidence=[document_id])
        assert response.status_code == 200, response.text
        events = client.get(f"{TENDER}/audit-log", headers=_headers()).json()["events"]
    approval = next(e for e in events if e["action"] == "BID_SECTION_APPROVED" and e["entity_id"] == str(SECTION_FIN_ID))
    assert approval["payload_json"]["evidence"][0]["document_id"] == document_id
    assert approval["payload_json"]["acknowledged_missing_items"] == ["Confirmed freight quote for EXW option"]


def test_clearing_with_an_upload_whose_bytes_changed_is_refused(v1_baseline) -> None:
    with TestClient(app) as client:
        document_id = upload_evidence(client)
        # Overwrite the stored file: its content no longer matches the hash recorded at upload.
        for path in v1_baseline._root.rglob("*"):
            if path.is_file():
                path.write_bytes(b"%PDF-1.4 tampered")
        response = _approve(client, evidence=[document_id])
    assert response.status_code == 422, response.text
    assert response.json()["detail"]["code"] == "EVIDENCE_HASH_MISMATCH"
