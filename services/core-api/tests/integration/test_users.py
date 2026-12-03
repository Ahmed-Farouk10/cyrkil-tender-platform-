"""Integration tests for DB-backed users: signatory-only creation and password verification."""

from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app.main import app
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import TENANT_CYRKIL_ID, USER_JEANLUC_ID, USER_KARIM_ID
from tests.integration.test_session3_e2e import _headers


@pytest.fixture(autouse=True)
def v1_baseline() -> None:
    reset_trial_to_v1()
    yield
    reset_trial_to_v1()


def test_only_the_signatory_creates_users_and_they_can_verify() -> None:
    username = f"test-{uuid4().hex[:8]}"
    body = {
        "username": username,
        "full_name": "Test User",
        "email": f"{username}@cyrkil-demo.eu",
        "role": "COMMERCIAL_LEAD",
        "password": uuid4().hex,
    }
    tenant = {"X-Tenant-ID": str(TENANT_CYRKIL_ID)}
    key = f"user-{uuid4()}"
    with TestClient(app) as client:
        refused = client.post("/api/v1/users", headers=_headers(USER_KARIM_ID, f"user-{uuid4()}"), json=body)
        assert refused.status_code == 403, refused.text

        created = client.post("/api/v1/users", headers=_headers(USER_JEANLUC_ID, key), json=body)
        assert created.status_code == 201, created.text
        assert "password" not in created.text.replace("has_password", "")
        # A replay of the signatory's key by someone else is refused, not served from the cache.
        assert client.post("/api/v1/users", headers=_headers(USER_KARIM_ID, key), json=body).status_code == 403
        again = client.post("/api/v1/users", headers=_headers(USER_JEANLUC_ID, f"user-{uuid4()}"), json=body)
        assert again.status_code == 409, again.text

        verify = lambda name, password: client.post(
            "/api/v1/users/verify", headers=tenant, json={"username": name, "password": password}
        )
        ok = verify(username.upper(), body["password"])
        assert ok.status_code == 200, ok.text
        assert ok.json()["id"] == created.json()["id"] and ok.json()["role"] == "COMMERCIAL_LEAD"
        assert verify(username, "wrong-password").status_code == 401
        assert verify("karim", "anything").status_code == 401  # env-only account: no DB password
        assert verify("test-nobody", body["password"]).status_code == 401
