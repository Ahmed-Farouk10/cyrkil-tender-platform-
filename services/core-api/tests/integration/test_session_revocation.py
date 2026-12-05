"""Per-user session revocation: the signatory ends a user's sessions; no other role can."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import USER_CLAIRE_ID, USER_JEANLUC_ID, USER_KARIM_ID
from tests.integration.test_session3_e2e import _headers


@pytest.fixture(autouse=True)
def v1_baseline() -> None:
    reset_trial_to_v1()


def _version(client: TestClient, user) -> int:
    resp = client.get(f"/api/v1/users/{user}/session-version", headers=_headers())
    assert resp.status_code == 200, resp.text
    return resp.json()["session_version"]


def test_only_the_signatory_can_end_a_users_sessions() -> None:
    with TestClient(app) as client:
        before = _version(client, USER_KARIM_ID)
        url = f"/api/v1/users/{USER_KARIM_ID}/revoke-sessions"

        denied = client.post(url, headers=_headers(USER_CLAIRE_ID, f"rev-{uuid4()}"))
        assert denied.status_code == 403, denied.text
        assert _version(client, USER_KARIM_ID) == before

        ok = client.post(url, headers=_headers(USER_JEANLUC_ID, f"rev-{uuid4()}"))
        assert ok.status_code == 200, ok.text
        assert ok.json()["session_version"] == before + 1
        assert _version(client, USER_KARIM_ID) == before + 1


def test_unknown_user_has_no_session_version() -> None:
    with TestClient(app) as client:
        assert client.get(f"/api/v1/users/{uuid4()}/session-version", headers=_headers()).status_code == 404
