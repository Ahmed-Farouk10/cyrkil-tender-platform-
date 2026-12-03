"""Product-first queries: who asks for a product and who is recorded as supplying it, under tenant RLS."""

from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, false, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import BoqItem, Supplier, SupplierEvaluation, Tender, TenderVersion
from app.db.rls import set_tenant_context
from app.modules.tenders.repository import cpv_condition


def _hs_condition(hs_code: str) -> ColumnElement[bool]:
    return func.regexp_replace(func.coalesce(BoqItem.hs_code, ""), r"\D", "", "g").like(f"{hs_code}%")


def _text_condition(text: str) -> ColumnElement[bool]:
    return or_(BoqItem.description.icontains(text, autoescape=True), Tender.title.icontains(text, autoescape=True))


class ProductRepository:
    """Exactly one of `hs_code` (digits) and `text` is set; `sector` may add CPV matches."""

    async def demand(
        self, session: AsyncSession, tenant_id: UUID, hs_code: str | None, text: str | None, sector: str | None
    ) -> list[Any]:
        """Rows (tender, closing_at_utc, source_url, boq_hs_code, by_hs, by_cpv, by_text), one per BoQ line."""
        await set_tenant_context(session, tenant_id)
        by_hs = _hs_condition(hs_code) if hs_code else false()
        by_text = _text_condition(text) if text else false()
        by_cpv = (
            or_(cpv_condition(BoqItem.cpv_code, sector), cpv_condition(Tender.sector_code, sector))
            if sector
            else false()
        )
        stmt = (
            select(
                Tender,
                TenderVersion.closing_at_utc,
                TenderVersion.official_source_url,
                BoqItem.hs_code,
                func.coalesce(by_hs, False),
                func.coalesce(by_cpv, False),
                func.coalesce(by_text, False),
            )
            .join(TenderVersion, TenderVersion.id == Tender.current_version_id)
            .outerjoin(BoqItem, BoqItem.tender_version_id == TenderVersion.id)
            .where(Tender.tenant_id == tenant_id, Tender.archived_at.is_(None), or_(by_hs, by_cpv, by_text))
            .order_by(Tender.is_simulated_seed.asc(), Tender.updated_at.desc(), Tender.id)
            .limit(200)
        )
        return list((await session.execute(stmt)).all())

    async def supply(
        self, session: AsyncSession, tenant_id: UUID, hs_code: str | None, text: str | None
    ) -> list[Any]:
        """Rows (supplier, boq_hs_code, is_simulated_seed) from evaluations on BoQ lines carrying an HS code."""
        await set_tenant_context(session, tenant_id)
        match = _hs_condition(hs_code) if hs_code else _text_condition(text or "")
        stmt = (
            select(Supplier, BoqItem.hs_code, Tender.is_simulated_seed)
            .join(SupplierEvaluation, SupplierEvaluation.supplier_id == Supplier.id)
            .join(BoqItem, BoqItem.id == SupplierEvaluation.boq_item_id)
            .join(TenderVersion, TenderVersion.id == BoqItem.tender_version_id)
            .join(Tender, Tender.id == TenderVersion.tender_id)
            .where(Supplier.tenant_id == tenant_id, and_(BoqItem.hs_code.is_not(None), match))
            .order_by(Supplier.legal_name, Supplier.id)
            .limit(200)
        )
        return list((await session.execute(stmt)).all())
