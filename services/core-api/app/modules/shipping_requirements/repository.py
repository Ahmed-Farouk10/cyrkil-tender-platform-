"""SQL for supply options, origin eligibility and the requirements checklist. No rules here."""

from collections.abc import Sequence
from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import OriginEligibility, SupplyCostLine, SupplyOption, SupplyRouteLeg, Tender, TenderRequirement


class ShippingRequirementsRepository:
    async def get_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender | None:
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def add_option(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, actor_id: UUID, values: dict[str, object]) -> SupplyOption:
        row = SupplyOption(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_id=tender_id,
            created_by=actor_id,
            created_at=datetime.now(UTC),
            **values,
        )
        session.add(row)
        await session.flush()
        return row

    async def add_cost_line(
        self, session: AsyncSession, tenant_id: UUID, option_id: UUID, kind: str, amount: object, note: str | None, source: str
    ) -> None:
        session.add(
            SupplyCostLine(id=uuid4(), tenant_id=tenant_id, option_id=option_id, kind=kind, amount=amount, note=note, source=source)
        )
        await session.flush()

    async def list_options(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Sequence[SupplyOption]:
        stmt = (
            select(SupplyOption)
            .where(SupplyOption.tenant_id == tenant_id, SupplyOption.tender_id == tender_id)
            .order_by(SupplyOption.created_at, SupplyOption.id)
        )
        return list((await session.execute(stmt)).scalars())

    async def cost_lines_for(self, session: AsyncSession, tenant_id: UUID, option_ids: Sequence[UUID]) -> Sequence[SupplyCostLine]:
        if not option_ids:
            return []
        stmt = (
            select(SupplyCostLine)
            .where(SupplyCostLine.tenant_id == tenant_id, SupplyCostLine.option_id.in_(option_ids))
            .order_by(SupplyCostLine.option_id, SupplyCostLine.id)
        )
        return list((await session.execute(stmt)).scalars())

    async def list_eligibility(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Sequence[OriginEligibility]:
        stmt = (
            select(OriginEligibility)
            .where(OriginEligibility.tenant_id == tenant_id, OriginEligibility.tender_id == tender_id)
            .order_by(OriginEligibility.country)
        )
        return list((await session.execute(stmt)).scalars())

    async def get_eligibility(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, country: str) -> OriginEligibility | None:
        stmt = select(OriginEligibility).where(
            OriginEligibility.tenant_id == tenant_id,
            OriginEligibility.tender_id == tender_id,
            OriginEligibility.country == country,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def add_eligibility(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, actor_id: UUID, country: str, eligible: bool, note: str) -> OriginEligibility:
        row = OriginEligibility(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_id=tender_id,
            country=country,
            eligible=eligible,
            source_note=note,
            recorded_by=actor_id,
            recorded_at=datetime.now(UTC),
        )
        session.add(row)
        await session.flush()
        return row

    async def add_requirement(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, actor_id: UUID, label: str, official_url: str | None) -> TenderRequirement:
        row = TenderRequirement(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_id=tender_id,
            label=label,
            status="OPEN",
            official_url=official_url,
            created_by=actor_id,
            created_at=datetime.now(UTC),
        )
        session.add(row)
        await session.flush()
        return row

    async def get_requirement(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, requirement_id: UUID) -> TenderRequirement | None:
        stmt = select(TenderRequirement).where(
            TenderRequirement.tenant_id == tenant_id,
            TenderRequirement.tender_id == tender_id,
            TenderRequirement.id == requirement_id,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def list_requirements(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Sequence[TenderRequirement]:
        stmt = (
            select(TenderRequirement)
            .where(TenderRequirement.tenant_id == tenant_id, TenderRequirement.tender_id == tender_id)
            .order_by(TenderRequirement.created_at, TenderRequirement.id)
        )
        return list((await session.execute(stmt)).scalars())

    async def get_option(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, option_id: UUID) -> SupplyOption | None:
        stmt = select(SupplyOption).where(
            SupplyOption.tenant_id == tenant_id,
            SupplyOption.tender_id == tender_id,
            SupplyOption.id == option_id,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def legs_for(self, session: AsyncSession, tenant_id: UUID, option_ids: Sequence[UUID]) -> Sequence[SupplyRouteLeg]:
        if not option_ids:
            return []
        stmt = (
            select(SupplyRouteLeg)
            .where(SupplyRouteLeg.tenant_id == tenant_id, SupplyRouteLeg.option_id.in_(option_ids))
            .order_by(SupplyRouteLeg.option_id, SupplyRouteLeg.seq)
        )
        return list((await session.execute(stmt)).scalars())

    async def replace_legs(self, session: AsyncSession, tenant_id: UUID, option_id: UUID, legs: list[dict[str, object]]) -> None:
        """Replace every leg of one option. The rows are removed and written again in the caller's transaction."""
        await session.execute(
            delete(SupplyRouteLeg).where(SupplyRouteLeg.tenant_id == tenant_id, SupplyRouteLeg.option_id == option_id)
        )
        for seq, leg in enumerate(legs, start=1):
            session.add(SupplyRouteLeg(id=uuid4(), tenant_id=tenant_id, option_id=option_id, seq=seq, **leg))
        await session.flush()
