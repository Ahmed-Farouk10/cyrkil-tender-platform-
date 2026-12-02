"""Data access repository for bid readiness aggregation and enquiries under tenant RLS."""

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db.models import (
    BidEnquiry,
    BidSection,
    LocalPartner,
    PartnerEvaluation,
    Supplier,
    SupplierEvaluation,
    Tender,
    TenderClause,
    TenderVersion,
    Tenant,
)
from app.db.rls import set_tenant_context


class ReadinessRepository:
    """Repository for loading bid readiness aggregates and creating draft enquiries."""

    async def get_bid_readiness_data(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> dict[str, Any] | None:
        """Load tenant, tender, active version, evaluations, partners, and bid sections."""
        await set_tenant_context(session, tenant_id)

        tenant_stmt = select(Tenant).where(Tenant.id == tenant_id)
        tenant = (await session.execute(tenant_stmt)).scalar_one_or_none()

        tender_stmt = (
            select(Tender)
            .where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
            .options(selectinload(Tender.versions))
        )
        tender = (await session.execute(tender_stmt)).scalar_one_or_none()
        if tender is None:
            return None

        active_version: TenderVersion | None = None
        if tender.current_version_id is not None:
            for ver in tender.versions:
                if ver.id == tender.current_version_id:
                    active_version = ver
                    break
            if active_version is None:
                ver_stmt = select(TenderVersion).where(
                    TenderVersion.tenant_id == tenant_id,
                    TenderVersion.id == tender.current_version_id,
                )
                active_version = (await session.execute(ver_stmt)).scalar_one_or_none()

        supplier_evals: list[SupplierEvaluation] = []
        suppliers: list[Supplier] = []
        partner_evals: list[PartnerEvaluation] = []
        partners: list[LocalPartner] = []

        if active_version is not None:
            sup_eval_stmt = select(SupplierEvaluation).where(
                SupplierEvaluation.tenant_id == tenant_id,
                SupplierEvaluation.tender_version_id == active_version.id,
            )
            supplier_evals = list((await session.execute(sup_eval_stmt)).scalars().all())
            supplier_ids = list({ev.supplier_id for ev in supplier_evals})
            if supplier_ids:
                sup_stmt = select(Supplier).where(
                    Supplier.tenant_id == tenant_id,
                    Supplier.id.in_(supplier_ids),
                )
                suppliers = list((await session.execute(sup_stmt)).scalars().all())

            part_eval_stmt = select(PartnerEvaluation).where(
                PartnerEvaluation.tenant_id == tenant_id,
                PartnerEvaluation.tender_id == tender_id,
                PartnerEvaluation.tender_version_id == active_version.id,
            )
            partner_evals = list((await session.execute(part_eval_stmt)).scalars().all())
            partner_ids = list({ev.partner_id for ev in partner_evals})
            if partner_ids:
                part_stmt = select(LocalPartner).where(
                    LocalPartner.tenant_id == tenant_id,
                    LocalPartner.id.in_(partner_ids),
                )
                partners = list((await session.execute(part_stmt)).scalars().all())

        sections_stmt = select(BidSection).where(
            BidSection.tenant_id == tenant_id,
            BidSection.tender_id == tender_id,
        )
        bid_sections = list((await session.execute(sections_stmt)).scalars().all())

        return {
            "tenant": tenant,
            "tender": tender,
            "active_version": active_version,
            "supplier_evals": supplier_evals,
            "suppliers": suppliers,
            "partner_evals": partner_evals,
            "partners": partners,
            "bid_sections": bid_sections,
        }

    async def get_tender_and_clause(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        clause_id: UUID,
    ) -> tuple[Tender | None, TenderClause | None]:
        """Verify tender and clause exist for the tenant under RLS."""
        await set_tenant_context(session, tenant_id)

        tender_stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        tender = (await session.execute(tender_stmt)).scalar_one_or_none()
        if tender is None:
            return None, None

        clause_stmt = select(TenderClause).where(
            TenderClause.tenant_id == tenant_id,
            TenderClause.id == clause_id,
        )
        clause = (await session.execute(clause_stmt)).scalar_one_or_none()
        return tender, clause

    async def create_bid_enquiry(
        self,
        session: AsyncSession,
        enquiry: BidEnquiry,
    ) -> BidEnquiry:
        """Persist a new draft BidEnquiry row."""
        session.add(enquiry)
        await session.flush()
        return enquiry

    async def list_bid_enquiries(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> list[tuple[BidEnquiry, str | None]] | None:
        """List saved BidEnquiry rows for a tender under tenant RLS."""
        await set_tenant_context(session, tenant_id)

        tender_stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        tender = (await session.execute(tender_stmt)).scalar_one_or_none()
        if tender is None:
            return None

        stmt = (
            select(BidEnquiry, TenderClause.clause_ref)
            .outerjoin(TenderClause, BidEnquiry.clause_id == TenderClause.id)
            .where(
                BidEnquiry.tenant_id == tenant_id,
                BidEnquiry.tender_id == tender_id,
            )
            .order_by(BidEnquiry.created_at.desc(), BidEnquiry.id.desc())
        )
        rows = (await session.execute(stmt)).all()
        return [(row[0], row[1]) for row in rows]
