"""A suspended Neon database is waited for; any other connection error still raises at once."""

import pytest

from app.db import session as db


class _Flaky:
    def __init__(self, failures: int, message: str) -> None:
        self.failures, self.message, self.calls = failures, message, 0

    def __call__(self, *args: object, **kwargs: object) -> str:
        self.calls += 1
        if self.calls <= self.failures:
            raise RuntimeError(self.message)
        return "connection"


@pytest.fixture(autouse=True)
def _no_sleep(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(db, "await_only", lambda awaitable: awaitable.close())


def test_waking_database_is_retried_until_it_answers() -> None:
    connect = _Flaky(2, "The endpoint is taking longer than expected to become active.")
    assert db.connect_with_wake_retry(connect, (), {}) == "connection"
    assert connect.calls == 3


def test_other_errors_are_not_retried() -> None:
    connect = _Flaky(1, "password authentication failed")
    with pytest.raises(RuntimeError, match="password"):
        db.connect_with_wake_retry(connect, (), {})
    assert connect.calls == 1


def test_gives_up_after_the_last_wait() -> None:
    connect = _Flaky(99, "taking longer than expected to become active")
    with pytest.raises(RuntimeError):
        db.connect_with_wake_retry(connect, (), {})
    assert connect.calls == len(db.WAKE_DELAYS_SECONDS) + 1
