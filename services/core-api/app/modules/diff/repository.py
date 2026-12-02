"""Data access repository for addendum ingestion and tender version diffing."""

from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db.models import (
    AuditLog,
    BidSection,
    BoqItem,
    LandedCostQuote,
    OutboxEvent,
    Supplier,
    SupplierCertificate,
    SupplierEvaluation,
    Tender,
    TenderClause,
    TenderDocument,
    TenderVersion,
    User,
)
from app.db.rls import set_tenant_context


class DiffRepository:
    """Repository for versioned tender diffing and atomic addendum propagation."""

    async def get_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender | None:
        await set_tenant_context(session, tenant_id)
        stmt = (
            select(Tender)
            .where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
            .options(selectinload(Tender.versions))
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_version_with_clauses(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        version_number: int,
    ) -> TenderVersion | None:
        await set_tenant_context(session, tenant_id)
        stmt = (
            select(TenderVersion)
            .where(
                TenderVersion.tenant_id == tenant_id,
                TenderVersion.tender_id == tender_id,
                TenderVersion.version_number == version_number,
            )
            .options(selectinload(TenderVersion.clauses))
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_version_by_id_with_clauses(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        version_id: UUID,
    ) -> TenderVersion | None:
        await set_tenant_context(session, tenant_id)
        stmt = (
            select(TenderVersion)
            .where(TenderVersion.tenant_id == tenant_id, TenderVersion.id == version_id)
            .options(selectinload(TenderVersion.clauses))
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def list_boq_items(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_version_id: UUID,
    ) -> list[BoqItem]:
        stmt = select(BoqItem).where(
            BoqItem.tenant_id == tenant_id,
            BoqItem.tender_version_id == tender_version_id,
        )
        return list((await session.execute(stmt)).scalars().all())

    async def list_supplier_evaluations_with_suppliers(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_version_id: UUID,
    ) -> list[tuple[SupplierEvaluation, Supplier]]:
        stmt = (
            select(SupplierEvaluation, Supplier)
            .join(Supplier, SupplierEvaluation.supplier_id == Supplier.id)
            .where(
                SupplierEvaluation.tenant_id == tenant_id,
                SupplierEvaluation.tender_version_id == tender_version_id,
            )
        )
        return list((await session.execute(stmt)).all())

    async def list_certificates_for_suppliers(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        supplier_ids: list[UUID],
    ) -> dict[UUID, list[SupplierCertificate]]:
        if not supplier_ids:
            return {}
        stmt = select(SupplierCertificate).where(
            SupplierCertificate.tenant_id == tenant_id,
            SupplierCertificate.supplier_id.in_(supplier_ids),
        )
        rows = (await session.execute(stmt)).scalars().all()
        grouped: dict[UUID, list[SupplierCertificate]] = {sid: [] for sid in supplier_ids}
        for cert in rows:
            grouped.setdefault(cert.supplier_id, []).append(cert)
        return grouped

    async def list_landed_cost_quotes_by_eval_ids(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        eval_ids: list[UUID],
    ) -> dict[UUID, list[LandedCostQuote]]:
        if not eval_ids:
            return {}
        stmt = select(LandedCostQuote).where(
            LandedCostQuote.tenant_id == tenant_id,
            LandedCostQuote.supplier_evaluation_id.in_(eval_ids),
        )
        rows = (await session.execute(stmt)).scalars().all()
        grouped: dict[UUID, list[LandedCostQuote]] = {}
        for quote in rows:
            grouped.setdefault(quote.supplier_evaluation_id, []).append(quote)
        return grouped

    async def list_bid_sections_with_reviewers(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> list[tuple[BidSection, str | None]]:
        stmt = (
            select(BidSection, User.full_name)
            .outerjoin(User, BidSection.assigned_reviewer_id == User.id)
            .where(
                BidSection.tenant_id == tenant_id,
                BidSection.tender_id == tender_id,
            )
            .order_by(BidSection.section_key.asc())
        )
        return list((await session.execute(stmt)).all())

    async def get_default_technical_reviewer_id(
        self,
        session: AsyncSession,
        tenant_id: UUID,
    ) -> UUID | None:
        stmt = (
            select(User.id)
            .where(User.tenant_id == tenant_id, User.role == "TECHNICAL_BID_LEAD")
            .limit(1)
        )
        uid = (await session.execute(stmt)).scalar_one_or_none()
        if uid is not None:
            return uid
        fallback = select(User.id).where(User.tenant_id == tenant_id).limit(1)
        return (await session.execute(fallback)).scalar_one_or_none()

    async def cancel_pending_deadline_reminders(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> int:
        stmt = (
            update(OutboxEvent)
            .where(
                OutboxEvent.tenant_id == tenant_id,
                OutboxEvent.tender_id == tender_id,
                OutboxEvent.status == "PENDING",
                OutboxEvent.event_type.like("DEADLINE_REMINDER%"),
            )
            .values(status="CANCELLED")
        )
        res = await session.execute(stmt)
        return int(res.rowcount or 0)

    async def get_latest_addendum_audit_payload(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        to_version_number: int,
    ) -> dict | None:
        stmt = (
            select(AuditLog)
            .where(
                AuditLog.tenant_id == tenant_id,
                AuditLog.tender_id == tender_id,
                AuditLog.action == "ADDENDUM_INGESTED",
            )
            .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        )
        for row in (await session.execute(stmt)).scalars().all():
            if row.payload_json.get("version_number") == to_version_number:
                return row.payload_json
        return None
