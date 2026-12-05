"""Data access repository for supplier comparison under tenant RLS."""

from datetime import date, timedelta
from typing import Any
from uuid import UUID, uuid4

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
from app.modules.items.schemas import placeholder_item_row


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

    async def add_supplier_evaluation(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        *,
        legal_name: str,
        supplier_role: str,
        origin_country: str,
        lei_or_reg_number: str | None,
        sanctions_screening_status: str,
        cert_codes: list[str],
        cert_expires_at: date | None,
    ) -> tuple[Supplier, SupplierEvaluation, list[str]] | None:
        """Create a Supplier, SupplierCertificate rows, and SupplierEvaluation on the active version."""
        await set_tenant_context(session, tenant_id)

        tender_stmt = select(Tender).where(
            Tender.tenant_id == tenant_id,
            Tender.id == tender_id,
        )
        tender = (await session.execute(tender_stmt)).scalar_one_or_none()
        if tender is None or tender.current_version_id is None:
            return None

        ver_stmt = select(TenderVersion).where(
            TenderVersion.tenant_id == tenant_id,
            TenderVersion.id == tender.current_version_id,
        )
        active_version = (await session.execute(ver_stmt)).scalar_one_or_none()
        if active_version is None:
            return None

        boq_stmt = (
            select(BoqItem)
            .where(
                BoqItem.tenant_id == tenant_id,
                BoqItem.tender_version_id == active_version.id,
            )
            # The notice's own items come before items read from an uploaded document.
            .order_by(BoqItem.source == "DOCUMENT", BoqItem.item_code, BoqItem.id)
            .limit(1)
        )
        boq_item = (await session.execute(boq_stmt)).scalar_one_or_none()
        if boq_item is None:
            boq_item = placeholder_item_row(tenant_id, active_version.id, tender.title)
            session.add(boq_item)
            await session.flush()

        supplier = Supplier(
            id=uuid4(),
            tenant_id=tenant_id,
            legal_name=legal_name,
            supplier_role=supplier_role,
            origin_country=origin_country.upper(),
            lei_or_reg_number=lei_or_reg_number,
            sanctions_screening_status=sanctions_screening_status,
            sanctions_source="Manual qualification intake",
        )
        session.add(supplier)
        await session.flush()

        cleaned_codes = [c.strip() for c in cert_codes if c.strip()]
        today = date.today()
        for code in cleaned_codes:
            session.add(
                SupplierCertificate(
                    id=uuid4(),
                    tenant_id=tenant_id,
                    supplier_id=supplier.id,
                    cert_code=code,
                    cert_scope=f"Tender {tender.external_ref} qualification",
                    issued_at=today,
                    expires_at=cert_expires_at,
                    verification_status="NEEDS_REVIEW",
                )
            )

        validity_end_date: date | None = None
        if active_version.closing_at_utc is not None:
            validity_end_date = active_version.closing_at_utc.date() + timedelta(
                days=active_version.bid_validity_days
            )

        # hard: a gap that makes the supplier NON_COMPLIANT. review: declared but unverified, so NEEDS_REVIEW.
        hard: list[str] = []
        review: list[str] = []
        if sanctions_screening_status in ("FLAGGED", "BLOCKED"):
            hard.append(f"Sanctions screening status is {sanctions_screening_status}.")

        required_certs = [str(c) for c in (boq_item.required_certs_json or [])]
        # Typed certificates are unverified, so none satisfies a requirement; a declared one needs review.
        for req in required_certs:
            if req in cleaned_codes:
                review.append(f"Missing required certificate: {req} (declared, not yet verified).")
            else:
                hard.append(f"Missing required certificate: {req}.")
        for code in cleaned_codes:
            if code not in required_certs:
                review.append(f"Declared certificate {code} is not yet verified.")

        if cleaned_codes and validity_end_date is not None and cert_expires_at < validity_end_date:
            hard.append(
                f"Certificates expire ({cert_expires_at}) before bid validity end ({validity_end_date})."
            )

        gap_reasons = hard + review
        # A supplier's own declaration is never COMPLIANT (SEC-07).
        compliance_status = "NON_COMPLIANT" if hard else "NEEDS_REVIEW" if review else "COMPLIANT"

        evaluation = SupplierEvaluation(
            id=uuid4(),
            tenant_id=tenant_id,
            boq_item_id=boq_item.id,
            supplier_id=supplier.id,
            tender_version_id=active_version.id,
            compliance_status=compliance_status,
            gap_reasons_json=gap_reasons,
            version=1,
        )
        session.add(evaluation)
        await session.flush()
        return supplier, evaluation, gap_reasons
