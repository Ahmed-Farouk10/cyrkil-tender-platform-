"""Audit chain under concurrency (AUD-04, SEC-06): parallel appends must never fork the chain."""

import asyncio
from uuid import uuid4

from sqlalchemy import select

from sqlalchemy.exc import IntegrityError
import pytest

from app.db.models import AuditLog
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal, engine
from app.modules.audit import service as audit_service
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID


@pytest.fixture(autouse=True)
def clean_trial_baseline():
    reset_trial_to_v1()
    yield
    reset_trial_to_v1()


async def _append_one(svc: audit_service.AuditService, i: int) -> None:
    async with AsyncSessionLocal() as session:
        await svc.append_audit_event(
            session, TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID,
            "TEST_PARALLEL_APPROVAL", "tender", TENDER_SEED_ID, {"i": i},
        )
        await session.commit()


@pytest.mark.asyncio
async def test_twenty_parallel_appends_keep_one_valid_chain() -> None:
    # Fails on the unchanged code: parallel writers read the same tip, so the chain forks and verify_chain is invalid.
    svc = audit_service.AuditService()
    async with AsyncSessionLocal() as session:
        before = (await svc.verify_chain(session, TENANT_CYRKIL_ID, TENDER_SEED_ID)).event_count

    await asyncio.gather(*(_append_one(svc, i) for i in range(20)))
    # Pooled asyncpg connections are bound to this test's loop; drop them before the next test reuses the engine.
    await engine.dispose()

    async with AsyncSessionLocal() as session:
        result = await svc.verify_chain(session, TENANT_CYRKIL_ID, TENDER_SEED_ID)
    await engine.dispose()
    assert result.valid is True
    assert result.event_count == before + 20


@pytest.mark.asyncio
async def test_database_refuses_a_second_link_on_the_same_tip() -> None:
    # Fails on the unchanged code: nothing in the database stops two rows sharing one prev_hash.
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        first = (
            await session.execute(
                select(AuditLog).where(AuditLog.tenant_id == TENANT_CYRKIL_ID, AuditLog.tender_id == TENDER_SEED_ID).order_by(AuditLog.created_at).limit(1)
            )
        ).scalar_one()
        fork = AuditLog(
            id=uuid4(), tenant_id=TENANT_CYRKIL_ID, tender_id=TENDER_SEED_ID, actor_id=USER_CLAIRE_ID,
            action="TEST_FORK", entity_type="tender", entity_id=TENDER_SEED_ID, payload_json={},
            prev_hash=first.prev_hash, record_hash="f" * 64,
            created_at=first.created_at,
        )
        session.add(fork)
        with pytest.raises(IntegrityError):
            await session.commit()
    await engine.dispose()
