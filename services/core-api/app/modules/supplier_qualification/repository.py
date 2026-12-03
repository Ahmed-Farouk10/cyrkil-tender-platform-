"""SQL for supplier qualification files and the tender items a consortium must cover."""

from collections.abc import Sequence
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import BoqItem, Supplier, SupplierDocument, Tender, TenderVersion


class QualificationRepository:
    async def get_supplier(self, session: AsyncSession, tenant_id: UUID, supplier_id: UUID) -> Supplier | None:
        stmt = select(Supplier).where(Supplier.tenant_id == tenant_id, Supplier.id == supplier_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_suppliers(self, session: AsyncSession, tenant_id: UUID, supplier_ids: Sequence[UUID]) -> list[Supplier]:
        stmt = select(Supplier).where(Supplier.tenant_id == tenant_id, Supplier.id.in_(supplier_ids))
        return list((await session.execute(stmt)).scalars())

    async def list_documents(self, session: AsyncSession, tenant_id: UUID, supplier_ids: Sequence[UUID]) -> list[SupplierDocument]:
        stmt = (
            select(SupplierDocument)
            .where(SupplierDocument.tenant_id == tenant_id, SupplierDocument.supplier_id.in_(supplier_ids))
            .order_by(SupplierDocument.created_at)
        )
        return list((await session.execute(stmt)).scalars())

    async def add_document(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        supplier_id: UUID,
        values: dict[str, object],
    ) -> SupplierDocument:
        document = SupplierDocument(id=uuid4(), tenant_id=tenant_id, supplier_id=supplier_id, **values)
        session.add(document)
        await session.flush()
        return document

    async def get_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender | None:
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def list_requirement_items(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[BoqItem]:
        """Items of the current version of the tender, with the certificates each one requires."""
        stmt = (
            select(BoqItem)
            .join(TenderVersion, TenderVersion.id == BoqItem.tender_version_id)
            .join(Tender, Tender.current_version_id == TenderVersion.id)
            .where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
            .order_by(BoqItem.item_code)
        )
        return list((await session.execute(stmt)).scalars())
