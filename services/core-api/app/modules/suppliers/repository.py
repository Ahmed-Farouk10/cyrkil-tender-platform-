"""Data access repository for supplier comparison under tenant RLS."""

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db.models import (
    BoqItem,
    LandedCostQuote,
    Supplier,
    SupplierCertificate,
    SupplierEvaluation,
    Tender,
    TenderVersion,
)
from app.db.rls import set_tenant_context


class SupplierRepository:
    """Repository for querying active tender version supplier evaluations, certs, and quotes."""

    async def get_supplier_comparison_data(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> dict[str, Any] | None:
        """Load active tender version, supplier evaluations, suppliers, certs, BoQ items, and quotes."""
        await set_tenant_context(session, tenant_id)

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

        if active_version is None:
            return {
                "tender": tender,
                "active_version": None,
                "evaluations": [],
                "suppliers": {},
                "certificates_by_supplier": {},
                "quotes_by_eval": {},
                "boq_items": {},
            }

        eval_stmt = select(SupplierEvaluation).where(
            SupplierEvaluation.tenant_id == tenant_id,
            SupplierEvaluation.tender_version_id == active_version.id,
        )
        evaluations = list((await session.execute(eval_stmt)).scalars().all())
        if not evaluations:
            return {
                "tender": tender,
                "active_version": active_version,
                "evaluations": [],
                "suppliers": {},
                "certificates_by_supplier": {},
                "quotes_by_eval": {},
                "boq_items": {},
            }

        supplier_ids = list({ev.supplier_id for ev in evaluations})
        eval_ids = [ev.id for ev in evaluations]
        boq_item_ids = list({ev.boq_item_id for ev in evaluations})

        suppliers_stmt = select(Supplier).where(
            Supplier.tenant_id == tenant_id,
            Supplier.id.in_(supplier_ids),
        )
        suppliers = {s.id: s for s in (await session.execute(suppliers_stmt)).scalars().all()}

        certs_stmt = select(SupplierCertificate).where(
            SupplierCertificate.tenant_id == tenant_id,
            SupplierCertificate.supplier_id.in_(supplier_ids),
        )
        certs_by_supplier: dict[UUID, list[SupplierCertificate]] = {sid: [] for sid in supplier_ids}
        for cert in (await session.execute(certs_stmt)).scalars().all():
            certs_by_supplier.setdefault(cert.supplier_id, []).append(cert)

        quotes_stmt = select(LandedCostQuote).where(
            LandedCostQuote.tenant_id == tenant_id,
            LandedCostQuote.supplier_evaluation_id.in_(eval_ids),
        )
        quotes_by_eval: dict[UUID, list[LandedCostQuote]] = {eid: [] for eid in eval_ids}
        for quote in (await session.execute(quotes_stmt)).scalars().all():
            quotes_by_eval.setdefault(quote.supplier_evaluation_id, []).append(quote)

        boq_stmt = select(BoqItem).where(
            BoqItem.tenant_id == tenant_id,
            BoqItem.id.in_(boq_item_ids),
        )
        boq_items = {b.id: b for b in (await session.execute(boq_stmt)).scalars().all()}

        return {
            "tender": tender,
            "active_version": active_version,
            "evaluations": evaluations,
            "suppliers": suppliers,
            "certificates_by_supplier": certs_by_supplier,
            "quotes_by_eval": quotes_by_eval,
            "boq_items": boq_items,
        }
