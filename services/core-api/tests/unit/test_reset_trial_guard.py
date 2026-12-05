"""The trial reset tool refuses production and any non-local database (SEC-05/13, AUD-02/03, GOV-08)."""

import pytest

from app.config import settings
from app.seed import reset_trial


class _ConnectionAttempted(AssertionError):
    pass


def _forbid_connection(*_args: object, **_kwargs: object) -> None:
    raise _ConnectionAttempted("reset_trial opened a database connection")


@pytest.fixture
def no_database(monkeypatch: pytest.MonkeyPatch) -> None:
    # Fails on the unchanged code: the guard is missing, so the reset reaches create_engine.
    monkeypatch.setattr(reset_trial, "create_engine", _forbid_connection)
    monkeypatch.setattr(settings, "cyrkil_env", "development")
    monkeypatch.setattr(settings, "vercel_env", "")
    monkeypatch.setattr(settings, "database_admin_url", "postgresql+psycopg://u:p@localhost:5432/cyrkil_tenders")
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("VERCEL_ENV", raising=False)


def test_refuses_when_cyrkil_env_is_production(no_database: None, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "cyrkil_env", "production")
    with pytest.raises(RuntimeError, match="refused"):
        reset_trial.reset_trial_to_v1()


def test_refuses_on_vercel(no_database: None, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VERCEL", "1")
    with pytest.raises(RuntimeError, match="refused"):
        reset_trial.reset_trial_to_v1()


def test_refuses_a_non_local_database_host(no_database: None, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "database_admin_url", "postgresql+psycopg://u:p@db.neon.tech/cyrkil_tenders")
    with pytest.raises(RuntimeError, match="refused"):
        reset_trial.reset_trial_to_v1()
