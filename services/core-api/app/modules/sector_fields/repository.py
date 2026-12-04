"""Tenant-scoped access to technical figures and their source versions."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import DocumentVersion, TenderDocument, TenderSectorField, TenderVersion


class SectorFieldRepository:
    async def list_fields(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID,
    ) -> Sequence[TenderSectorField]:
        stmt = select(TenderSectorField).where(
            TenderSectorField.tenant_id == tenant_id, TenderSectorField.tender_id == tender_id,
        )
        stmt = stmt.order_by(
            TenderSectorField.document_version_id, TenderSectorField.page,
            TenderSectorField.field, TenderSectorField.verbatim_quote, TenderSectorField.id,
        )
        return (await session.scalars(stmt)).all()

    async def confirmed_with_sources(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID,
    ) -> Sequence[tuple[TenderSectorField, str]]:
        stmt = (
            select(TenderSectorField, DocumentVersion.document_name)
            .join(DocumentVersion, DocumentVersion.id == TenderSectorField.document_version_id)
            .where(
                TenderSectorField.tenant_id == tenant_id, TenderSectorField.tender_id == tender_id,
                TenderSectorField.status == "CONFIRMED",
                DocumentVersion.tenant_id == tenant_id, DocumentVersion.tender_id == tender_id,
            )
            .order_by(DocumentVersion.document_name, TenderSectorField.page, TenderSectorField.id)
        )
        return [(figure, name) for figure, name in await session.execute(stmt)]

    async def get_field(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, field_id: UUID,
    ) -> TenderSectorField | None:
        return await session.scalar(select(TenderSectorField).where(
            TenderSectorField.tenant_id == tenant_id, TenderSectorField.tender_id == tender_id,
            TenderSectorField.id == field_id,
        ))

    async def version_fields(
        self, session: AsyncSession, version: DocumentVersion,
    ) -> Sequence[TenderSectorField]:
        stmt = select(TenderSectorField).where(
            TenderSectorField.tenant_id == version.tenant_id, TenderSectorField.tender_id == version.tender_id,
            TenderSectorField.document_version_id == version.id,
        )
        return (await session.scalars(stmt)).all()

    async def unversioned_documents(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID,
    ) -> Sequence[TenderDocument]:
        stmt = (
            select(TenderDocument)
            .join(TenderVersion, TenderVersion.id == TenderDocument.tender_version_id)
            .where(
                TenderDocument.tenant_id == tenant_id, TenderVersion.tenant_id == tenant_id,
                TenderVersion.tender_id == tender_id, TenderDocument.is_restricted.is_(False),
                ~exists().where(
                    DocumentVersion.tender_document_id == TenderDocument.id,
                    DocumentVersion.tenant_id == tenant_id,
                    DocumentVersion.tender_id == tender_id,
                ),
            )
            .order_by(TenderVersion.version_number, TenderDocument.filename, TenderDocument.id)
        )
        return (await session.scalars(stmt)).all()
