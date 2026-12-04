"""SQL for bid-input extractions: passage counts, the stored result, and the audited confirmations. No rules here."""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import AuditLog, BidInputExtraction, DocumentChunk, Tender

EXTRACTED_ACTION = "BID_INPUTS_EXTRACTED"
CONFIRMED_ACTION = "BID_INPUT_CONFIRMED"


class BidInputsRepository:
    async def get_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender | None:
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def count_passages(self, session: AsyncSession, tenant_id: UUID, version_id: UUID) -> int:
        stmt = select(func.count()).select_from(DocumentChunk).where(
            DocumentChunk.tenant_id == tenant_id, DocumentChunk.tender_version_id == version_id
        )
        return int((await session.execute(stmt)).scalar_one())

    def add_extraction(self, session: AsyncSession, row: BidInputExtraction) -> None:
        session.add(row)

    async def latest_extraction(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> BidInputExtraction | None:
        stmt = (
            select(BidInputExtraction)
            .where(BidInputExtraction.tenant_id == tenant_id, BidInputExtraction.tender_id == tender_id)
            .order_by(BidInputExtraction.created_at.desc(), BidInputExtraction.id)
            .limit(1)
        )
        return (await session.execute(stmt)).scalars().first()

    async def get_extraction(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, extraction_id: UUID
    ) -> BidInputExtraction | None:
        stmt = select(BidInputExtraction).where(
            BidInputExtraction.tenant_id == tenant_id,
            BidInputExtraction.tender_id == tender_id,
            BidInputExtraction.id == extraction_id,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def confirmations(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, extraction_id: UUID
    ) -> dict[str, UUID]:
        """item_key -> the person who confirmed it, read from the audit log."""
        stmt = select(AuditLog).where(
            AuditLog.tenant_id == tenant_id,
            AuditLog.tender_id == tender_id,
            AuditLog.action == CONFIRMED_ACTION,
            AuditLog.entity_id == extraction_id,
        )
        rows = (await session.execute(stmt)).scalars().all()
        return {str(row.payload_json.get("item_key")): row.actor_id for row in rows}
