"""Queries of the executive brief. The brief's own row, plus reads of certificates, tender documents, awards, signals,
tender versions and the signatory."""

from collections.abc import Sequence
from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import BidOutcome, ExecBrief, MarketAwardRecord, SignalReview, SupplierCertificate, Tender, TenderDocument, TenderVersion, User


class ExecBriefRepository:
    async def get_or_create(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> ExecBrief:
        row = (
            await session.execute(select(ExecBrief).where(ExecBrief.tenant_id == tenant_id, ExecBrief.tender_id == tender_id))
        ).scalar_one_or_none()
        if row is None:
            row = ExecBrief(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender_id,
                status="DRAFT",
                hidden_bullets=[],
                added_bullets=[],
                updated_at=datetime.now(UTC),
            )
            session.add(row)
            await session.flush()
        return row

    async def flag_for_reapproval(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> bool:
        """An approved brief whose inputs changed goes back to NEEDS_REAPPROVAL. True when a row changed."""
        result = await session.execute(
            update(ExecBrief)
            .where(ExecBrief.tenant_id == tenant_id, ExecBrief.tender_id == tender_id, ExecBrief.status == "APPROVED")
            .values(status="NEEDS_REAPPROVAL", updated_at=datetime.now(UTC))
        )
        return bool(result.rowcount)

    async def supplier_certificates(self, session: AsyncSession, tenant_id: UUID, supplier_id: UUID) -> Sequence[SupplierCertificate]:
        stmt = (
            select(SupplierCertificate)
            .where(SupplierCertificate.tenant_id == tenant_id, SupplierCertificate.supplier_id == supplier_id)
            .order_by(SupplierCertificate.cert_code, SupplierCertificate.expires_at)
        )
        return list((await session.execute(stmt)).scalars())

    async def tender_documents(self, session: AsyncSession, tenant_id: UUID, version_id: UUID) -> Sequence[TenderDocument]:
        stmt = (
            select(TenderDocument)
            .where(TenderDocument.tenant_id == tenant_id, TenderDocument.tender_version_id == version_id)
            .order_by(TenderDocument.filename)
        )
        return list((await session.execute(stmt)).scalars())

    async def similar_awards(self, session: AsyncSession, buyer_name: str, cpv_division: str) -> Sequence[MarketAwardRecord]:
        """Awards by this buyer in one CPV division, newest first. Simulated seed rows are excluded, as in analytics."""
        stmt = (
            select(MarketAwardRecord)
            .where(
                func.lower(MarketAwardRecord.buyer_name) == buyer_name.lower(),
                func.substr(MarketAwardRecord.cpv_code, 1, 2) == cpv_division,
                MarketAwardRecord.is_simulated_seed.is_(False),
            )
            .order_by(MarketAwardRecord.awarded_on.desc().nulls_last(), MarketAwardRecord.notice_ref)
            .limit(50)
        )
        return list((await session.execute(stmt)).scalars())

    async def confirmed_wins(self, session: AsyncSession, tenant_id: UUID, exclude_tender_id: UUID) -> Sequence[tuple[BidOutcome, Tender]]:
        """Bid outcomes a person confirmed as WON, on other tenders, with each tender (for buyer and CPV matching)."""
        stmt = (
            select(BidOutcome, Tender)
            .join(Tender, Tender.id == BidOutcome.tender_id)
            .where(
                BidOutcome.tenant_id == tenant_id,
                BidOutcome.tender_id != exclude_tender_id,
                BidOutcome.outcome == "WON",
                BidOutcome.confirmed_by.is_not(None),
            )
        )
        return list((await session.execute(stmt)).all())

    async def confirmed_world_bank_reviews(self, session: AsyncSession, tenant_id: UUID) -> Sequence[SignalReview]:
        stmt = select(SignalReview).where(
            SignalReview.tenant_id == tenant_id,
            SignalReview.signal_source == "WORLD_BANK",
            SignalReview.status == "CONFIRMED",
        )
        return list((await session.execute(stmt)).scalars())

    async def earliest_version(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> TenderVersion | None:
        stmt = (
            select(TenderVersion)
            .where(TenderVersion.tenant_id == tenant_id, TenderVersion.tender_id == tender_id)
            .order_by(TenderVersion.version_number)
            .limit(1)
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def user_name(self, session: AsyncSession, tenant_id: UUID, user_id: UUID) -> str | None:
        stmt = select(User.full_name).where(User.tenant_id == tenant_id, User.id == user_id)
        return (await session.execute(stmt)).scalar_one_or_none()
