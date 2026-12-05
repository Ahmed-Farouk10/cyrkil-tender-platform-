"""Data access repository for bid_sections, approval_records, and export readiness."""

from typing import Any
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import (
    ApprovalRecord,
    BidSection,
    OutboxEvent,
    Supplier,
    SupplierEvaluation,
    Tender,
    TenderVersion,
    User,
)
from app.db.rls import set_tenant_context


class GovernanceRepository:
    """Repository for bid section state transitions and export validation."""

    async def get_tender(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> Tender | None:
        await set_tenant_context(session, tenant_id)
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_user_role(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        user_id: UUID,
    ) -> str | None:
        await set_tenant_context(session, tenant_id)
        stmt = select(User.role).where(User.tenant_id == tenant_id, User.id == user_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_tender_version(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        version_id: UUID,
    ) -> TenderVersion | None:
        stmt = select(TenderVersion).where(
            TenderVersion.tenant_id == tenant_id,
            TenderVersion.id == version_id,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def list_bid_sections_with_reviewers(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> list[tuple[BidSection, str | None]]:
        await set_tenant_context(session, tenant_id)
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

    async def get_bid_section(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        section_id: UUID,
    ) -> BidSection | None:
        await set_tenant_context(session, tenant_id)
        stmt = select(BidSection).where(
            BidSection.tenant_id == tenant_id,
            BidSection.tender_id == tender_id,
            BidSection.id == section_id,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def atomic_transition_section(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        section_id: UUID,
        expected_version: int,
        target_status: str,
        approved_tender_version_id: UUID | None,
        clear_missing_items: bool,
        assigned_reviewer_id: UUID | None = None,
        submitted_by_id: UUID | None = None,
    ) -> int:
        """Execute optimistic-locked UPDATE on bid_sections; return affected rowcount."""
        values: dict[str, Any] = {
            "status": target_status,
            "version": BidSection.version + 1,
        }
        if assigned_reviewer_id is not None:
            values["assigned_reviewer_id"] = assigned_reviewer_id
        if submitted_by_id is not None:
            values["submitted_by_id"] = submitted_by_id
        if target_status == "APPROVED":
            values["approved_tender_version_id"] = approved_tender_version_id
            if clear_missing_items:
                values["missing_items_json"] = []

        stmt = (
            update(BidSection)
            .where(
                BidSection.id == section_id,
                BidSection.tenant_id == tenant_id,
                BidSection.tender_id == tender_id,
                BidSection.version == expected_version,
            )
            .values(**values)
        )
        res = await session.execute(stmt)
        return int(res.rowcount or 0)

    async def create_approval_record(
        self,
        session: AsyncSession,
        record: ApprovalRecord,
    ) -> ApprovalRecord:
        session.add(record)
        await session.flush()
        return record

    async def create_outbox_event(
        self,
        session: AsyncSession,
        event: OutboxEvent,
    ) -> OutboxEvent:
        session.add(event)
        await session.flush()
        return event

    async def list_supplier_evaluations_with_names(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_version_id: UUID,
    ) -> list[tuple[SupplierEvaluation, str]]:
        stmt = (
            select(SupplierEvaluation, Supplier.legal_name)
            .join(Supplier, SupplierEvaluation.supplier_id == Supplier.id)
            .where(
                SupplierEvaluation.tenant_id == tenant_id,
                SupplierEvaluation.tender_version_id == tender_version_id,
            )
        )
        return list((await session.execute(stmt)).all())

    async def count_approvals_by_others(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        version_id: UUID,
        exporter_id: UUID,
    ) -> int:
        """Approvals of this tender version by anyone but the exporter (four-eyes on export)."""
        stmt = select(func.count()).select_from(ApprovalRecord).where(
            ApprovalRecord.tenant_id == tenant_id,
            ApprovalRecord.tender_version_id == version_id,
            ApprovalRecord.reviewer_id != exporter_id,
        )
        return int((await session.execute(stmt)).scalar_one())
