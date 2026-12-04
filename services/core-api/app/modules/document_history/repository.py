"""SQL for document versions and bid sections. No rules here."""

from collections.abc import Sequence
from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import BidSection, DocumentVersion, Tender


class DocumentHistoryRepository:
    async def get_tender(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, *, lock: bool = False,
    ) -> Tender | None:
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        return (await session.execute(stmt.with_for_update() if lock else stmt)).scalar_one_or_none()

    async def get_version(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, version_id: UUID) -> DocumentVersion | None:
        stmt = select(DocumentVersion).where(
            DocumentVersion.tenant_id == tenant_id,
            DocumentVersion.tender_id == tender_id,
            DocumentVersion.id == version_id,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def next_version_number(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, document_name: str) -> int:
        stmt = select(func.coalesce(func.max(DocumentVersion.version_number), 0)).where(
            DocumentVersion.tenant_id == tenant_id,
            DocumentVersion.tender_id == tender_id,
            DocumentVersion.document_name == document_name,
        )
        return int((await session.execute(stmt)).scalar_one()) + 1

    async def add_version(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, actor_id: UUID, values: dict[str, object]) -> DocumentVersion:
        row = DocumentVersion(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_id=tender_id,
            recorded_by=actor_id,
            recorded_at=datetime.now(UTC),
            is_current=False,
            **values,
        )
        session.add(row)
        await session.flush()
        return row

    async def list_versions(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Sequence[DocumentVersion]:
        stmt = (
            select(DocumentVersion)
            .where(DocumentVersion.tenant_id == tenant_id, DocumentVersion.tender_id == tender_id)
            .order_by(DocumentVersion.document_name, DocumentVersion.version_number)
        )
        return list((await session.execute(stmt)).scalars())

    async def current_version(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, document_name: str) -> DocumentVersion | None:
        stmt = select(DocumentVersion).where(
            DocumentVersion.tenant_id == tenant_id,
            DocumentVersion.tender_id == tender_id,
            DocumentVersion.document_name == document_name,
            DocumentVersion.is_current.is_(True),
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_section(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, section_key: str) -> BidSection | None:
        stmt = select(BidSection).where(
            BidSection.tenant_id == tenant_id,
            BidSection.tender_id == tender_id,
            BidSection.section_key == section_key,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def mark_approved_sections_for_reapproval(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[str]:
        """APPROVED becomes NEEDS_REAPPROVAL, the one transition allowed from APPROVED on a content change."""
        stmt = (
            update(BidSection)
            .where(
                BidSection.tenant_id == tenant_id,
                BidSection.tender_id == tender_id,
                BidSection.status == "APPROVED",
            )
            .values(status="NEEDS_REAPPROVAL", version=BidSection.version + 1)
            .returning(BidSection.section_key)
        )
        keys = [row[0] for row in (await session.execute(stmt)).all()]
        return sorted(keys)
