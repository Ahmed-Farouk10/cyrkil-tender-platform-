"""SQL for private tenders: one tender row and its first version."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import BoqItem, Tender, TenderVersion
from app.modules.private_requests.schemas import PrivateItemInput

MANUAL_SOURCE = "MANUAL"


class PrivateRequestsRepository:
    async def add_tender(self, session: AsyncSession, tenant_id: UUID, values: dict[str, object]) -> Tender:
        tender = Tender(id=uuid4(), tenant_id=tenant_id, **values)
        session.add(tender)
        await session.flush()
        return tender

    async def add_items(
        self, session: AsyncSession, tenant_id: UUID, version_id: UUID, items: list[PrivateItemInput]
    ) -> None:
        """Items typed in by hand: source MANUAL, nothing confirmed, no quantity or unit that was not entered."""
        for position, item in enumerate(items, start=1):
            session.add(
                BoqItem(
                    id=uuid4(),
                    tenant_id=tenant_id,
                    tender_version_id=version_id,
                    item_code=f"ITEM-{position}",
                    description=item.description,
                    quantity=item.quantity,
                    unit_of_measure=item.unit,
                    required_certs_json=[],
                    match_status="NEEDS_REVIEW",
                    source=MANUAL_SOURCE,
                    verification_status="NEEDS_REVIEW",
                    details_json={},
                )
            )
        await session.flush()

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
