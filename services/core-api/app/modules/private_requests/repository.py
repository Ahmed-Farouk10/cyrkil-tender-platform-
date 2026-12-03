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
        closing_time_published: bool,
        buyer_timezone: str | None,
    ) -> TenderVersion:
        version = TenderVersion(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_id=tender_id,
            version_number=1,
            change_type="PRIVATE_CREATED",
            closing_at_utc=closing_at_utc,
            closing_time_published=closing_time_published,
            buyer_timezone=buyer_timezone,
            timezone_published=buyer_timezone is not None,
            bid_validity_days=120,
            deadline_status="ACTIVE",
            official_source_url=None,
            published_at=datetime.now(UTC),
        )
        session.add(version)
        await session.flush()
        return version
