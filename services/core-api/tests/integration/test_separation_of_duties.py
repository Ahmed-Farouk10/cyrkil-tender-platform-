"""Separation of duties on bid sections, and identity refusals that must be 401/403 and never 500.

Audit rows: GOV-01/02 and SEC-02 (submitter and signatory), SEC-04/GOV-06 (invalid identity).
"""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

from app.config import settings
from app.db.urls import psycopg_url
from app.main import app
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import (
    SECTION_ADMIN_ID,
    SECTION_FIN_ID,
    TENDER_SEED_ID,
    TENDER_V1_ID,
    USER_CLAIRE_ID,
    USER_JEANLUC_ID,
    USER_KARIM_ID,
)
from tests.integration.evidence_helpers import clear_missing_items_for_export
from tests.integration.test_session3_e2e import _headers

TENDER = f"/api/v1/tenders/{TENDER_SEED_ID}"


@pytest.fixture(autouse=True)
def v1_baseline() -> None:
    reset_trial_to_v1()
    yield
    reset_trial_to_v1()


def _transition(client: TestClient, actor, section, target: str, version: int, key: str | None = None):
    return client.post(
        f"{TENDER}/bid-sections/{section}/transition",
        headers=_headers(actor, key or f"sod-{uuid4()}"),
        json={"target_status": target, "expected_version": version, "rationale": "sod test", "clear_missing_items": False},
    )


def _export(client: TestClient, actor):
    return client.post(
        f"{TENDER}/bids/export",
        headers=_headers(actor, f"sod-exp-{uuid4()}"),
        json={"draft_preview": False},
    )


def _drop_approvals_by_others_on_v1() -> None:
    """Leave only the signatory's approvals on the current version (admin-only test setup)."""
    engine = create_engine(psycopg_url(settings.database_admin_url))
    try:
        with engine.begin() as conn:
            conn.execute(
                text("DELETE FROM approval_records WHERE tender_version_id = :v1 AND reviewer_id <> :jeanluc"),
                {"v1": str(TENDER_V1_ID), "jeanluc": str(USER_JEANLUC_ID)},
            )
    finally:
        engine.dispose()


def test_submitter_cannot_approve_their_own_section() -> None:
    with TestClient(app) as client:
        # Karim sends the financial section back to draft, then submits it himself.
        assert _transition(client, USER_KARIM_ID, SECTION_FIN_ID, "DRAFT", 1).status_code == 200
        assert _transition(client, USER_KARIM_ID, SECTION_FIN_ID, "IN_REVIEW", 2).status_code == 200

        # Karim is the commercial approver, but he submitted it: approval must be refused.
        own = _transition(client, USER_KARIM_ID, SECTION_FIN_ID, "APPROVED", 3)
        assert own.status_code == 403, own.text
        assert own.json()["detail"]["code"] == "SEGREGATION_OF_DUTIES"

        # Someone else may still approve it.
        other = _transition(client, USER_JEANLUC_ID, SECTION_FIN_ID, "APPROVED", 3)
        assert other.status_code == 200, other.text


def test_signatory_cannot_export_when_no_one_else_approved() -> None:
    clear_missing_items_for_export()
    _drop_approvals_by_others_on_v1()
    with TestClient(app) as client:
        assert _transition(client, USER_JEANLUC_ID, SECTION_FIN_ID, "APPROVED", 1).status_code == 200
        assert _transition(client, USER_CLAIRE_ID, SECTION_ADMIN_ID, "IN_REVIEW", 1).status_code == 200
        assert _transition(client, USER_JEANLUC_ID, SECTION_ADMIN_ID, "APPROVED", 2).status_code == 200

        exported = _export(client, USER_JEANLUC_ID)
        assert exported.status_code == 403, exported.text
        assert exported.json()["detail"]["code"] == "SEGREGATION_OF_DUTIES"


def test_signatory_may_export_once_another_person_approved() -> None:
    clear_missing_items_for_export()
    with TestClient(app) as client:
        assert _transition(client, USER_KARIM_ID, SECTION_FIN_ID, "APPROVED", 1).status_code == 200
        assert _transition(client, USER_CLAIRE_ID, SECTION_ADMIN_ID, "IN_REVIEW", 1).status_code == 200
        assert _transition(client, USER_JEANLUC_ID, SECTION_ADMIN_ID, "APPROVED", 2).status_code == 200

        exported = _export(client, USER_JEANLUC_ID)
        assert exported.status_code == 200, exported.text


def test_unknown_actor_write_is_refused_with_403() -> None:
    with TestClient(app) as client:
        # A stale session for a deleted user, or a forged id: a write must be refused, not crash.
        resp = _transition(client, uuid4(), SECTION_ADMIN_ID, "IN_REVIEW", 1)
        assert resp.status_code == 403, resp.text
        assert resp.json()["detail"]["code"] == "UNKNOWN_ACTOR"


def test_malformed_identity_headers_are_401() -> None:
    with TestClient(app) as client:
        bad_actor = client.get(f"{TENDER}/bid-sections", headers={**_headers(), "X-Actor-ID": "not-a-uuid"})
        assert bad_actor.status_code == 401, bad_actor.text
        bad_tenant = client.get(f"{TENDER}/bid-sections", headers={"X-Tenant-ID": "nope"})
        assert bad_tenant.status_code == 401, bad_tenant.text


def test_unknown_tenant_is_refused_with_403() -> None:
    with TestClient(app) as client:
        resp = client.get(f"{TENDER}/bid-sections", headers={"X-Tenant-ID": str(uuid4())})
        assert resp.status_code == 403, resp.text
        assert resp.json()["detail"]["code"] == "UNKNOWN_TENANT"
        assert client.get(f"{TENDER}/bid-sections", headers=_headers()).status_code == 200
