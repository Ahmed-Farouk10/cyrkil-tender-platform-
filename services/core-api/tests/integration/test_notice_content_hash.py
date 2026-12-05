"""An imported notice is hashed from what was recorded, not from its reference string (SEC-08, FUN-05)."""

from hashlib import sha256
from uuid import UUID

from httpx import AsyncClient
import pytest
from sqlalchemy import select

from app.db.models import TenderDocument, TenderVersion
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.trial_seed import TENANT_CYRKIL_ID
from tests.integration.test_tender_monitoring import _import, baseline, client  # noqa: F401


async def _notice_hash(tender_id: str) -> str:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        versions = select(TenderVersion.id).where(TenderVersion.tender_id == UUID(tender_id))
        doc = (
            await session.execute(
                select(TenderDocument).where(
                    TenderDocument.doc_kind == "OFFICIAL_NOTICE",
                    TenderDocument.tender_version_id.in_(versions),
                )
            )
        ).scalar_one()
        return doc.sha256_hash


@pytest.mark.asyncio
async def test_notice_hash_is_not_the_hash_of_its_reference(client: AsyncClient) -> None:
    # Fails on the unchanged code: the stored hash is sha256 of external_ref, not of the notice record.
    ref = "TEST-HASH-REF-1"
    body = await _import(client, ref=ref)
    stored = await _notice_hash(body["tender_id"])
    assert stored != sha256(ref.encode("utf-8")).hexdigest()
