"""SQL for the bid file. No business rules here: the service decides, this module reads and writes rows."""

from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import (
    AuditLog,
    BidDecision,
    BidEnquiry,
    BidGuarantee,
    BidPackageFile,
    BidPackageRule,
    BidSection,
    Rfq,
    Supplier,
    SupplierQuote,
    Tender,
    TenderClause,
    TenderVersion,
)

# Set by the diff service when an addendum is ingested.
ADDENDUM_CHANGE_TYPE = "OFFICIAL_CORRIGENDUM"


class BidFileRepository:
    async def get_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender | None:
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_version(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, version_id: UUID) -> TenderVersion | None:
        stmt = select(TenderVersion).where(
            TenderVersion.tenant_id == tenant_id,
            TenderVersion.tender_id == tender_id,
            TenderVersion.id == version_id,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def current_clauses(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[TenderClause]:
        stmt = (
            select(TenderClause)
            .join(Tender, Tender.current_version_id == TenderClause.tender_version_id)
            .where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
            .order_by(TenderClause.page_number, TenderClause.clause_ref)
        )
        return list((await session.execute(stmt)).scalars())

    async def section_counts(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> tuple[int, int]:
        """(total sections, sections not yet APPROVED) for the tender."""
        stmt = select(
            func.count(BidSection.id),
            func.count(BidSection.id).filter(BidSection.status != "APPROVED"),
        ).where(BidSection.tenant_id == tenant_id, BidSection.tender_id == tender_id)
        total, unapproved = (await session.execute(stmt)).one()
        return int(total), int(unapproved)

    async def latest_decision(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> BidDecision | None:
        stmt = (
            select(BidDecision)
            .where(BidDecision.tenant_id == tenant_id, BidDecision.tender_id == tender_id)
            .order_by(BidDecision.decided_at.desc(), BidDecision.id.desc())
            .limit(1)
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def latest_bid_decision(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> BidDecision | None:
        """The most recent decision that is a BID (not NO_BID), whichever row names the chosen supplier."""
        stmt = (
            select(BidDecision)
            .where(BidDecision.tenant_id == tenant_id, BidDecision.tender_id == tender_id, BidDecision.decision == "BID")
            .order_by(BidDecision.decided_at.desc(), BidDecision.id.desc())
            .limit(1)
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def add_decision(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        actor_id: UUID,
        decision: str,
        rationale: str,
        supplier_id: UUID | None = None,
    ) -> BidDecision:
        row = BidDecision(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_id=tender_id,
            decision=decision,
            rationale=rationale,
            decided_by=actor_id,
            decided_at=datetime.now(UTC),
            supplier_id=supplier_id,
        )
        session.add(row)
        await session.flush()
        return row

    async def get_supplier(self, session: AsyncSession, tenant_id: UUID, supplier_id: UUID) -> Supplier | None:
        stmt = select(Supplier).where(Supplier.tenant_id == tenant_id, Supplier.id == supplier_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_rfq(self, session: AsyncSession, tenant_id: UUID, rfq_id: UUID) -> Rfq | None:
        stmt = select(Rfq).where(Rfq.tenant_id == tenant_id, Rfq.id == rfq_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def find_rfq(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, supplier_id: UUID) -> Rfq | None:
        stmt = select(Rfq).where(Rfq.tenant_id == tenant_id, Rfq.tender_id == tender_id, Rfq.supplier_id == supplier_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def add_rfq(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, supplier_id: UUID, actor_id: UUID) -> Rfq:
        row = Rfq(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_id=tender_id,
            supplier_id=supplier_id,
            created_by=actor_id,
            created_at=datetime.now(UTC),
        )
        session.add(row)
        await session.flush()
        return row

    async def list_rfqs(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Sequence[tuple[Rfq, str]]:
        stmt = (
            select(Rfq, Supplier.legal_name)
            .join(Supplier, Supplier.id == Rfq.supplier_id)
            .where(Rfq.tenant_id == tenant_id, Rfq.tender_id == tender_id)
            .order_by(Rfq.created_at, Rfq.id)
        )
        return list((await session.execute(stmt)).all())

    async def add_quote(self, session: AsyncSession, tenant_id: UUID, values: dict[str, object]) -> SupplierQuote:
        row = SupplierQuote(id=uuid4(), tenant_id=tenant_id, received_at=datetime.now(UTC), **values)
        session.add(row)
        await session.flush()
        return row

    async def quotes_for_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Sequence[tuple[SupplierQuote, str]]:
        stmt = (
            select(SupplierQuote, Supplier.legal_name)
            .join(Rfq, Rfq.id == SupplierQuote.rfq_id)
            .join(Supplier, Supplier.id == Rfq.supplier_id)
            .where(SupplierQuote.tenant_id == tenant_id, Rfq.tender_id == tender_id)
            .order_by(SupplierQuote.received_at, SupplierQuote.id)
        )
        return list((await session.execute(stmt)).all())

    async def addenda(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID
    ) -> list[tuple[TenderVersion, dict[str, Any]]]:
        """Addendum versions in order, each with the payload of its ADDENDUM_INGESTED audit row (ref and summary)."""
        versions = (
            await session.execute(
                select(TenderVersion)
                .where(
                    TenderVersion.tenant_id == tenant_id,
                    TenderVersion.tender_id == tender_id,
                    TenderVersion.change_type == ADDENDUM_CHANGE_TYPE,
                )
                .order_by(TenderVersion.version_number)
            )
        ).scalars().all()
        audits = await session.execute(
            select(AuditLog.entity_id, AuditLog.payload_json).where(
                AuditLog.tenant_id == tenant_id,
                AuditLog.tender_id == tender_id,
                AuditLog.action == "ADDENDUM_INGESTED",
            )
        )
        payload_by_version = {entity_id: payload for entity_id, payload in audits.all()}
        return [(version, payload_by_version.get(version.id, {})) for version in versions]

    async def get_enquiry(self, session: AsyncSession, tenant_id: UUID, enquiry_id: UUID) -> BidEnquiry | None:
        stmt = select(BidEnquiry).where(BidEnquiry.tenant_id == tenant_id, BidEnquiry.id == enquiry_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def list_guarantees(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[BidGuarantee]:
        stmt = (
            select(BidGuarantee)
            .where(BidGuarantee.tenant_id == tenant_id, BidGuarantee.tender_id == tender_id)
            .order_by(BidGuarantee.recorded_at, BidGuarantee.id)
        )
        return list((await session.execute(stmt)).scalars())

    async def get_guarantee(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, guarantee_id: UUID) -> BidGuarantee | None:
        stmt = select(BidGuarantee).where(
            BidGuarantee.tenant_id == tenant_id, BidGuarantee.tender_id == tender_id, BidGuarantee.id == guarantee_id
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def add_guarantee(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, values: dict[str, Any]) -> BidGuarantee:
        row = BidGuarantee(id=uuid4(), tenant_id=tenant_id, tender_id=tender_id, recorded_at=datetime.now(UTC), **values)
        session.add(row)
        await session.flush()
        return row

    async def list_package_files(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[BidPackageFile]:
        stmt = (
            select(BidPackageFile)
            .where(BidPackageFile.tenant_id == tenant_id, BidPackageFile.tender_id == tender_id)
            .order_by(BidPackageFile.envelope, BidPackageFile.position, BidPackageFile.id)
        )
        return list((await session.execute(stmt)).scalars())

    async def get_package_file(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, file_id: UUID) -> BidPackageFile | None:
        stmt = select(BidPackageFile).where(
            BidPackageFile.tenant_id == tenant_id, BidPackageFile.tender_id == tender_id, BidPackageFile.id == file_id
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def add_package_file(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, values: dict[str, Any]) -> BidPackageFile:
        row = BidPackageFile(id=uuid4(), tenant_id=tenant_id, tender_id=tender_id, recorded_at=datetime.now(UTC), **values)
        session.add(row)
        await session.flush()
        return row

    async def get_package_rules(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> BidPackageRule | None:
        stmt = select(BidPackageRule).where(BidPackageRule.tenant_id == tenant_id, BidPackageRule.tender_id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def add_package_rules(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, values: dict[str, Any]) -> BidPackageRule:
        row = BidPackageRule(id=uuid4(), tenant_id=tenant_id, tender_id=tender_id, **values)
        session.add(row)
        await session.flush()
        return row
