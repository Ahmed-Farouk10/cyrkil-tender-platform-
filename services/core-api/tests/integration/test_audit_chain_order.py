"""Regression: audit events appended within one clock tick must still verify as a valid chain."""

from datetime import UTC, datetime

import pytest

from app.db.session import AsyncSessionLocal, engine
from app.modules.audit import service as audit_service
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID


@pytest.fixture(autouse=True)
def clean_trial_baseline():
    reset_trial_to_v1()
    yield
    reset_trial_to_v1()


class _FrozenClock(datetime):
    """Simulates a coarse OS clock that does not advance between appends."""

    @classmethod
    def now(cls, tz=None):  # noqa: ANN001, ANN206
        return datetime(2026, 12, 2, 12, 0, 0, tzinfo=UTC)


@pytest.mark.asyncio
async def test_same_tick_appends_keep_chain_order(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(audit_service, "datetime", _FrozenClock)
    svc = audit_service.AuditService()
    async with AsyncSessionLocal() as session:
        for i in range(5):
            await svc.append_audit_event(
                session, TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID,
                "TEST_SAME_TICK", "tender", TENDER_SEED_ID, {"i": i},
            )
        await session.commit()

    async with AsyncSessionLocal() as session:
        result = await svc.verify_chain(session, TENANT_CYRKIL_ID, TENDER_SEED_ID)
    # Pooled asyncpg connections are bound to this test's loop; drop them before other tests reuse the engine.
    await engine.dispose()
    assert result.valid is True
