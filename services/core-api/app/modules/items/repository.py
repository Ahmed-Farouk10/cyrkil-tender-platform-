"""Data access for tender items under tenant RLS."""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import (
    BoqItem,
    Supplier,
    SupplierCertificate,
    SupplierEvaluation,
    Tender,
    TenderDocument,
    TenderVersion,
    User,
)
from app.db.rls import set_tenant_context

UPLOAD_KIND = "BYOT_UPLOAD"


class ItemRepository:
    """Queries for items, uploaded documents and the suppliers they are compared with."""

    async def active_version(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, *, lock: bool = False
    ) -> tuple[Tender, TenderVersion] | None:
        await set_tenant_context(session, tenant_id)
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        tender = (await session.execute(stmt.with_for_update() if lock else stmt)).scalar_one_or_none()
        if tender is None or tender.current_version_id is None:
            return None
        version = await session.get(TenderVersion, tender.current_version_id)
        return None if version is None else (tender, version)

    async def list_items(self, session: AsyncSession, version_id: UUID) -> list[BoqItem]:
        stmt = select(BoqItem).where(BoqItem.tender_version_id == version_id).order_by(BoqItem.item_code, BoqItem.id)
        return list((await session.execute(stmt)).scalars())

    async def get_item(self, session: AsyncSession, version_id: UUID, item_id: UUID) -> BoqItem | None:
        stmt = select(BoqItem).where(BoqItem.tender_version_id == version_id, BoqItem.id == item_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def list_uploads(self, session: AsyncSession, tender_id: UUID) -> list[TenderDocument]:
        stmt = (
            select(TenderDocument)
            .join(TenderVersion, TenderDocument.tender_version_id == TenderVersion.id)
            .where(TenderVersion.tender_id == tender_id, TenderDocument.doc_kind == UPLOAD_KIND)
            .order_by(TenderVersion.version_number, TenderDocument.filename)
        )
        return list((await session.execute(stmt)).scalars())

    async def find_upload(self, session: AsyncSession, version_id: UUID, sha256: str) -> TenderDocument | None:
        stmt = select(TenderDocument).where(
            TenderDocument.tender_version_id == version_id,
            TenderDocument.doc_kind == UPLOAD_KIND,
            TenderDocument.sha256_hash == sha256,
        )
        return (await session.execute(stmt.limit(1))).scalar_one_or_none()

    async def count_document_items(self, session: AsyncSession, version_id: UUID, document_id: UUID) -> int:
        stmt = select(func.count(BoqItem.id)).where(
            BoqItem.tender_version_id == version_id, BoqItem.document_id == document_id
        )
        return (await session.execute(stmt)).scalar_one()

    async def evaluated_suppliers(
        self, session: AsyncSession, version_id: UUID
    ) -> tuple[list[tuple[SupplierEvaluation, Supplier]], dict[UUID, list[SupplierCertificate]]]:
        stmt = (
            select(SupplierEvaluation, Supplier)
            .join(Supplier, SupplierEvaluation.supplier_id == Supplier.id)
            .where(SupplierEvaluation.tender_version_id == version_id)
            .order_by(Supplier.legal_name, Supplier.id)
        )
        rows = [(ev, supplier) for ev, supplier in (await session.execute(stmt)).all()]
        certs: dict[UUID, list[SupplierCertificate]] = {supplier.id: [] for _, supplier in rows}
        if certs:
            found = await session.execute(select(SupplierCertificate).where(SupplierCertificate.supplier_id.in_(certs)))
            for cert in found.scalars():
                certs[cert.supplier_id].append(cert)
        return rows, certs

    async def user_names(self, session: AsyncSession, ids: set[UUID]) -> dict[UUID, str]:
        if not ids:
            return {}
        stmt = select(User.id, User.full_name).where(User.id.in_(ids))
        return {user_id: name for user_id, name in (await session.execute(stmt)).all()}
