"""Reservation logic is exercised only with local stubs."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
import hashlib
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "tests" / "ai_eval"))
from recording_budget import BudgetError, Ledger  # noqa: E402


def manifest():
    return {"provider": "cloudflare", "fallback": "disabled", "model": "model-a", "prompt": "fixed",
            "schema": {"type": "object"}, "operations": ["answer"],
            "passages": [{"id": "one", "sha256": hashlib.sha256(b"source").hexdigest()}]}


def inputs():
    return {"prompt": "fixed", "schema": {"type": "object"}, "passages": [{"id": "one", "text": "source"}]}


def test_reserves_before_dispatch_and_keeps_failed_attempts(tmp_path):
    path = tmp_path / "ledger.sqlite"
    ledger = Ledger(path, manifest())
    now = datetime(2026, 1, 1, 1, tzinfo=UTC)
    def fail():
        with pytest.raises(BudgetError):
            Ledger(path, manifest()).reserve("model-a", "answer", 1001, now, timedelta(seconds=1))
        raise TimeoutError()
    with pytest.raises(TimeoutError):
        ledger.dispatch("model-a", "answer", 500, now, timedelta(seconds=1), fail, **inputs())
    Ledger(path, manifest()).reserve("model-a", "answer", 1000, now, timedelta(seconds=1))
    with pytest.raises(BudgetError):
        ledger.reserve("model-a", "answer", 1, now, timedelta(seconds=1))


def test_window_pins_and_provider_are_checked_before_dispatch(tmp_path):
    path = tmp_path / "ledger.sqlite"
    ledger = Ledger(path, manifest())
    now = datetime(2026, 1, 1, 5, 59, 59, tzinfo=UTC)
    for model, operation, when, duration in [
        ("model-a", "answer", now, timedelta(seconds=1)),
        ("model-a", "answer", now.replace(hour=6), timedelta(seconds=1)),
        ("model-b", "answer", now.replace(hour=1), timedelta(seconds=1)),
        ("model-a", "embed", now.replace(hour=1), timedelta(seconds=1)),
    ]:
        with pytest.raises(BudgetError):
            ledger.dispatch(model, operation, 1, when, duration, lambda: pytest.fail("dispatched"), **inputs())
    with pytest.raises(BudgetError):
        Ledger(path, {**manifest(), "prompt": "changed"})
    with pytest.raises(BudgetError):
        Ledger(tmp_path / "other.sqlite", {**manifest(), "fallback": "gemini"})


def test_concurrent_reservations_cannot_exceed_limit(tmp_path):
    ledger = Ledger(tmp_path / "ledger.sqlite", manifest())
    def reserve(_):
        try:
            ledger.reserve("model-a", "answer", 800, datetime(2026, 1, 1, 1, tzinfo=UTC), timedelta(seconds=1))
            return True
        except BudgetError:
            return False
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(reserve, range(2))) == [False, True]


def test_retry_is_a_new_reservation_and_bad_hash_is_rejected(tmp_path):
    now = datetime(2026, 1, 1, 1, tzinfo=UTC)
    ledger = Ledger(tmp_path / "ledger.sqlite", manifest())
    for _ in range(2):
        ledger.dispatch("model-a", "answer", 750, now, timedelta(seconds=1), lambda: None, **inputs())
    with pytest.raises(BudgetError):
        ledger.dispatch("model-a", "answer", 1, now, timedelta(seconds=1), lambda: pytest.fail("dispatched"), **inputs())
    with pytest.raises(BudgetError):
        Ledger(tmp_path / "bad.sqlite", {**manifest(), "passages": [{"id": "one", "sha256": "x" * 64}]})


@pytest.mark.parametrize("replacement", [
    {"prompt": "changed"}, {"schema": {"type": "array"}},
    {"passages": [{"id": "one", "text": "changed"}]},
    {"passages": [{"id": "two", "text": "source"}]},
])
def test_input_changes_fail_before_dispatch(tmp_path, replacement):
    ledger = Ledger(tmp_path / "ledger.sqlite", manifest())
    with pytest.raises(BudgetError):
        ledger.dispatch("model-a", "answer", 1, datetime(2026, 1, 1, 1, tzinfo=UTC), timedelta(seconds=1),
                        lambda: pytest.fail("dispatched"), **{**inputs(), **replacement})


def test_reordered_passages_fail_before_dispatch(tmp_path):
    passages = [{"id": "one", "text": "source"}, {"id": "two", "text": "second"}]
    pinned = [{"id": p["id"], "sha256": hashlib.sha256(p["text"].encode()).hexdigest()} for p in passages]
    ledger = Ledger(tmp_path / "ledger.sqlite", {**manifest(), "passages": pinned})
    with pytest.raises(BudgetError):
        ledger.validate_inputs("fixed", {"type": "object"}, list(reversed(passages)))
