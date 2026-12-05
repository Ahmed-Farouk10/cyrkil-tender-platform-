"""Role gate on approvals/export and recorded checklist acknowledgement, against live cyrkil-postgres."""

from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from prometheus_client import REGISTRY
import pytest

from app.main import app
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import (
    SECTION_ADMIN_ID,
    SECTION_FIN_ID,
    SECTION_SUPPLIER_ID,
    TENDER_SEED_ID,
    USER_CLAIRE_ID,
    USER_JEANLUC_ID,
    USER_KARIM_ID,
)
from tests.integration.evidence_helpers import clear_missing_items_for_export, install_local_store, upload_evidence
from tests.integration.test_session3_e2e import _headers

TENDER = f"/api/v1/tenders/{TENDER_SEED_ID}"


@pytest.fixture(autouse=True)
def v1_baseline() -> None:
    reset_trial_to_v1()
    yield
    reset_trial_to_v1()


def _transition(client: TestClient, actor: UUID, section: UUID, target: str, version: int, key: str | None = None, **extra):
    headers = _headers(actor, key or f"role-{uuid4()}")
    headers.update(extra.pop("headers", {}))
    return client.post(
        f"{TENDER}/bid-sections/{section}/transition",
        headers=headers,
        json={"target_status": target, "expected_version": version, "rationale": "role gate test", **extra},
    )


def _export(client: TestClient, actor: UUID, key: str | None = None, draft: bool = False):
    return client.post(
        f"{TENDER}/bids/export",
        headers=_headers(actor, key or f"role-exp-{uuid4()}"),
        json={"draft_preview": draft},
    )


def test_approval_requires_stored_role_and_ignores_role_header() -> None:
    denials = REGISTRY.get_sample_value("cyrkil_role_denials_total") or 0.0
    with TestClient(app) as client:
        wrong = _transition(
            client, USER_CLAIRE_ID, SECTION_FIN_ID, "APPROVED", 1,
            headers={"X-Actor-Role": "AUTHORIZED_SIGNATORY"},
        )
        assert wrong.status_code == 403, wrong.text
        assert wrong.json()["detail"] == {
            "code": "ROLE_NOT_PERMITTED",
            "required_roles": ["COMMERCIAL_LEAD", "AUTHORIZED_SIGNATORY"],
            "actor_role": "TECHNICAL_BID_LEAD",
        }
        unknown = _transition(client, uuid4(), SECTION_FIN_ID, "APPROVED", 1)
        assert unknown.status_code == 403 and unknown.json()["detail"]["code"] == "UNKNOWN_ACTOR"

        # Anyone may submit for review.
        submitted = _transition(client, USER_KARIM_ID, SECTION_ADMIN_ID, "IN_REVIEW", 1)
        assert submitted.status_code == 200, submitted.text
        # Submitting must not make the submitter the section's reviewer.
        sections = client.get(f"{TENDER}/bid-sections", headers=_headers()).json()["sections"]
        admin_sec = next(s for s in sections if s["id"] == str(SECTION_ADMIN_ID))
        assert admin_sec["assigned_reviewer_id"] == str(USER_JEANLUC_ID)
        admin = _transition(client, USER_KARIM_ID, SECTION_ADMIN_ID, "APPROVED", 2)
        assert admin.status_code == 403
        assert admin.json()["detail"]["required_roles"] == ["AUTHORIZED_SIGNATORY"]

        right = _transition(client, USER_KARIM_ID, SECTION_FIN_ID, "APPROVED", 1, key="role-fin-replay")
        assert right.status_code == 200, right.text
        # A cached approval must not be replayable by an actor who could not have made it.
        replay = _transition(client, USER_CLAIRE_ID, SECTION_FIN_ID, "APPROVED", 1, key="role-fin-replay")
        assert replay.status_code == 403, replay.text

        assert _transition(client, USER_CLAIRE_ID, SECTION_SUPPLIER_ID, "NEEDS_REAPPROVAL", 1).status_code == 200
        by_signatory = _transition(client, USER_JEANLUC_ID, SECTION_SUPPLIER_ID, "APPROVED", 2)
        assert by_signatory.status_code == 200, by_signatory.text

    assert REGISTRY.get_sample_value("cyrkil_role_denials_total") == denials + 3  # the unknown actor is refused earlier


def test_export_is_signatory_only_and_stale_export_still_409() -> None:
    clear_missing_items_for_export()
    with TestClient(app) as client:
        for actor in (USER_CLAIRE_ID, USER_KARIM_ID):
            denied = _export(client, actor)
            assert denied.status_code == 403, denied.text
            assert denied.json()["detail"]["required_roles"] == ["AUTHORIZED_SIGNATORY"]
        stale = _export(client, USER_JEANLUC_ID)
        assert stale.status_code == 409, stale.text
        assert stale.json()["detail"]["code"] == "STALE_VERSION_APPROVAL_BLOCKED"
        assert _export(client, USER_CLAIRE_ID, draft=True).status_code == 200

        # Four-eyes on export: the commercial lead approves the financial section, the signatory the admin file.
        for approver, section, version in ((USER_KARIM_ID, SECTION_FIN_ID, 1), (USER_JEANLUC_ID, SECTION_ADMIN_ID, 1)):
            if section == SECTION_ADMIN_ID:
                assert _transition(client, USER_CLAIRE_ID, section, "IN_REVIEW", version).status_code == 200
                version += 1
            ok = _transition(client, approver, section, "APPROVED", version, clear_missing_items=False)
            assert ok.status_code == 200, ok.text
        exported = _export(client, USER_JEANLUC_ID, key="role-exp-replay")
        assert exported.status_code == 200, exported.text
        assert _export(client, USER_CLAIRE_ID, key="role-exp-replay").status_code == 403


def test_cleared_items_are_recorded_in_the_hash_chain(monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:
    install_local_store(monkeypatch, tmp_path)
    with TestClient(app) as client:
        evidence = upload_evidence(client)
        assert _transition(client, USER_CLAIRE_ID, SECTION_ADMIN_ID, "IN_REVIEW", 1).status_code == 200
        approved = _transition(
            client, USER_JEANLUC_ID, SECTION_ADMIN_ID, "APPROVED", 2,
            clear_missing_items=True, evidence_document_ids=[evidence],
        )
        assert approved.status_code == 200, approved.text

        events = client.get(f"{TENDER}/audit-log", headers=_headers()).json()["events"]
        approval = next(e for e in events if e["action"] == "BID_SECTION_APPROVED" and e["entity_id"] == str(SECTION_ADMIN_ID))
        payload = approval["payload_json"]
        assert payload["acknowledged_missing_items"] == ["Signed Bid Bond (2%)", "Notarized Power of Attorney"]
        assert payload["acknowledged_by"] == str(USER_JEANLUC_ID)
        assert payload["acknowledged_at"]
        submit = next(e for e in events if e["action"] == "BID_SECTION_TRANSITIONED" and e["entity_id"] == str(SECTION_ADMIN_ID))
        assert "acknowledged_missing_items" not in submit["payload_json"]

        verify = client.get(f"{TENDER}/audit-log/verify", headers=_headers()).json()
        assert verify["valid"] is True


def test_leaving_approved_or_blocked_requires_section_approver_or_signatory() -> None:
    # SUPPLIER_SELECTION is seeded APPROVED; the commercial lead is not its approver.
    with TestClient(app) as client:
        for target in ("NEEDS_REAPPROVAL", "BLOCKED"):
            denied = _transition(client, USER_KARIM_ID, SECTION_SUPPLIER_ID, target, 1)
            assert denied.status_code == 403, denied.text
            assert denied.json()["detail"]["required_roles"] == ["TECHNICAL_BID_LEAD", "AUTHORIZED_SIGNATORY"]

        blocked = _transition(client, USER_CLAIRE_ID, SECTION_SUPPLIER_ID, "BLOCKED", 1, key="role-sup-block")
        assert blocked.status_code == 200, blocked.text
        assert _transition(client, USER_KARIM_ID, SECTION_SUPPLIER_ID, "BLOCKED", 1, key="role-sup-block").status_code == 403

        for target in ("DRAFT", "IN_REVIEW"):
            assert _transition(client, USER_KARIM_ID, SECTION_SUPPLIER_ID, target, 2).status_code == 403
        unblocked = _transition(client, USER_JEANLUC_ID, SECTION_SUPPLIER_ID, "IN_REVIEW", 2)
        assert unblocked.status_code == 200, unblocked.text

        # Anyone may block a draft, and replay that request, but only an approver may unblock it.
        for _ in range(2):
            raised = _transition(client, USER_KARIM_ID, SECTION_ADMIN_ID, "BLOCKED", 1, key="role-adm-block")
            assert raised.status_code == 200, raised.text
        assert _transition(client, USER_CLAIRE_ID, SECTION_ADMIN_ID, "DRAFT", 2).status_code == 403
        assert _transition(client, USER_JEANLUC_ID, SECTION_ADMIN_ID, "DRAFT", 2).status_code == 200
