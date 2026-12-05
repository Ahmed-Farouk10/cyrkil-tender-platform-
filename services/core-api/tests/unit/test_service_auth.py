"""Service auth: core-api accepts a request only with the BFF's shared secret (CYRKIL_BFF_SECRET).

Health probes stay open. A forged X-Tenant-ID / X-Actor-ID without the secret must be refused.
"""

from fastapi.testclient import TestClient
import pytest

from app.config import settings
from app.main import app
from app.seed.trial_seed import TENANT_CYRKIL_ID, USER_JEANLUC_ID

SECRET_HEADER = "X-CYRKIL-BFF-SECRET"
SECRET = "unit-test-bff-secret-0123456789abcdef"
FORGED_IDENTITY = {
    "X-Tenant-ID": str(TENANT_CYRKIL_ID),
    "X-Actor-ID": str(USER_JEANLUC_ID),  # the signatory: the most valuable identity to forge
}


@pytest.fixture
def secret_set(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(settings.__dict__, "cyrkil_bff_secret", SECRET)
    monkeypatch.setitem(settings.__dict__, "cyrkil_env", "development")


def test_forged_identity_without_secret_is_401(secret_set: None) -> None:
    with TestClient(app) as client:
        resp = client.get("/api/v1/tenders", headers=FORGED_IDENTITY)
    assert resp.status_code == 401, resp.text


def test_wrong_secret_is_401(secret_set: None) -> None:
    with TestClient(app) as client:
        resp = client.get("/api/v1/tenders", headers={**FORGED_IDENTITY, SECRET_HEADER: SECRET + "x"})
    assert resp.status_code == 401, resp.text


def test_right_secret_passes_the_gate(secret_set: None) -> None:
    with TestClient(app) as client:
        resp = client.get("/api/v1/tenders", headers={**FORGED_IDENTITY, SECRET_HEADER: SECRET})
    # Exactly 200: a 5xx from a broken handler must not count as "the gate let it through".
    assert resp.status_code == 200, resp.text


def test_metrics_needs_the_secret_and_health_stays_open(secret_set: None) -> None:
    with TestClient(app) as client:
        assert client.get("/metrics").status_code == 401
        assert client.get("/metrics", headers={SECRET_HEADER: SECRET}).status_code == 200
        assert client.get("/healthz").status_code == 200


def test_production_without_secret_refuses_every_route(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(settings.__dict__, "cyrkil_bff_secret", "")
    monkeypatch.setitem(settings.__dict__, "cyrkil_env", "production")
    with TestClient(app) as client:
        assert client.get("/metrics").status_code == 401
        assert client.get("/api/v1/tenders", headers=FORGED_IDENTITY).status_code == 401
        assert client.get("/healthz").status_code == 200


def test_local_and_test_configs_without_secret_keep_working(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(settings.__dict__, "cyrkil_bff_secret", "")
    monkeypatch.setitem(settings.__dict__, "cyrkil_env", "development")
    with TestClient(app) as client:
        assert client.get("/metrics").status_code == 200


def test_vercel_production_counts_as_production(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(settings.__dict__, "cyrkil_bff_secret", "")
    monkeypatch.setitem(settings.__dict__, "cyrkil_env", "development")
    monkeypatch.setitem(settings.__dict__, "vercel_env", "production")
    with TestClient(app) as client:
        assert client.get("/metrics").status_code == 401


@pytest.mark.parametrize("given", ["", "x", SECRET[:-1], SECRET + "0", SECRET.upper()])
def test_only_the_exact_secret_passes(secret_set: None, given: str) -> None:
    with TestClient(app) as client:
        resp = client.get("/metrics", headers={SECRET_HEADER: given})
    assert resp.status_code == 401, given
