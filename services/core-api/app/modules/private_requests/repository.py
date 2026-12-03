"""SQL for private tenders: one tender row and its first version."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Tender, TenderVersion


class PrivateRequestsRepository:
    async def add_tender(self, session: AsyncSession, tenant_id: UUID, values: dict[str, object]) -> Tender:
        tender = Tender(id=uuid4(), tenant_id=tenant_id, **values)
        session.add(tender)
        await session.flush()
        return tender

    async def add_first_version(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        closing_at_utc: datetime | None,
    ) -> TenderVersion:
        version = TenderVersion(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_id=tender_id,
            version_number=1,
            change_type="PRIVATE_CREATED",
            closing_at_utc=closing_at_utc,
            closing_time_published=False,
            timezone_published=False,
            bid_validity_days=120,
            deadline_status="ACTIVE",
            official_source_url=None,
            published_at=datetime.now(UTC),
        )
        session.add(version)
        await session.flush()
        return version
