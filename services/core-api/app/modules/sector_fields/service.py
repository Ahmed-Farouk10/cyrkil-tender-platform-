"""Extract and review technical figures in the same transaction as their audit and outbox records."""

from collections import defaultdict
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import DocumentVersion, OutboxEvent, TenderDocument, TenderSectorField
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.document_history.repository import DocumentHistoryRepository
from app.modules.document_qa.repository import DocumentQaRepository
from app.modules.governance.repository import GovernanceRepository
from app.modules.items.documents import text_pages
from app.modules.sector_fields.repository import SectorFieldRepository
from app.modules.sector_fields.rules import SectorFigure, extract_sector_fields
from app.modules.sector_fields.schemas import (
    SectorFieldItem,
    SectorFieldReview,
    SectorFieldsResponse,
    SectorFieldSource,
)


class SectorFieldService:
    def __init__(self) -> None:
        self._repository = SectorFieldRepository()
        self._history = DocumentHistoryRepository()
        self._passages = DocumentQaRepository()
        self._users = GovernanceRepository()
        self._idempotency = IdempotencyService()
        self._audit = AuditService()

    async def record_version(self, session: AsyncSession, version: DocumentVersion, actor_id: UUID) -> None:
        """The caller holds the tender lock and commits the document and figures together."""
        figures = extract_sector_fields(text_pages(version.extracted_text or ""))
        await self._record_figures(session, version, actor_id, figures)

    async def record_unversioned_document(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, actor_id: UUID, document: TenderDocument,
    ) -> None:
        """Keep a version for figures from ordinary uploads and previously stored passages."""
        text = document.extracted_text
        if not text:
            by_page: dict[int, list[str]] = defaultdict(list)
            for chunk in await self._passages.chunks_of_document(session, tenant_id, document.id):
                by_page[chunk.page].append(chunk.text)
            text = "\f".join("\n".join(by_page.get(page, ())) for page in range(1, max(by_page, default=0) + 1))
        figures = extract_sector_fields(text_pages(text))
        if not figures:
            return
        number = await self._history.next_version_number(session, tenant_id, tender_id, document.filename)
        version = await self._history.add_version(session, tenant_id, tender_id, actor_id, {
            "document_name": document.filename,
            "version_number": number,
            "sha256": document.sha256_hash,
            "source": document.doc_kind,
            "change_note": "",
            "extracted_text": text,
            "tender_document_id": document.id,
        })
        await self._record_figures(session, version, actor_id, figures)

    async def _record_figures(
        self, session: AsyncSession, version: DocumentVersion, actor_id: UUID, figures: list[SectorFigure],
    ) -> None:
        if not figures:
            return
        existing = {
            (row.field, row.value, row.unit, row.page, row.verbatim_quote)
            for row in await self._repository.version_fields(session, version)
        }
        rows = [
            TenderSectorField(
                id=uuid4(), tenant_id=version.tenant_id, tender_id=version.tender_id, document_version_id=version.id,
                field=figure.field, value=figure.value, unit=figure.unit, page=figure.page,
                verbatim_quote=figure.verbatim_quote, status="NEEDS_REVIEW",
            )
            for figure in figures
            if (figure.field, figure.value, figure.unit, figure.page, figure.verbatim_quote) not in existing
        ]
        if rows:
            session.add_all(rows)
            await self._record(
                session, version.tenant_id, version.tender_id, actor_id, "SECTOR_FIELDS_EXTRACTED",
                "document_version", version.id, {"field_ids": [str(row.id) for row in rows]},
            )

    async def list_fields(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> SectorFieldsResponse:
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        return await self._response(session, tenant_id, tender_id)

    async def extract(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, actor_id: UUID, key: str,
    ) -> SectorFieldsResponse:
        async def apply() -> SectorFieldsResponse:
            for version in await self._history.list_versions(session, tenant_id, tender_id):
                await self.record_version(session, version, actor_id)
            for document in await self._repository.unversioned_documents(session, tenant_id, tender_id):
                await self.record_unversioned_document(session, tenant_id, tender_id, actor_id, document)
            return await self._response(session, tenant_id, tender_id)

        return await self._once(session, tenant_id, tender_id, actor_id, key, "extract", {}, SectorFieldsResponse, apply)

    async def review(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, actor_id: UUID, key: str,
        field_id: UUID, payload: SectorFieldReview,
    ) -> SectorFieldItem:
        async def apply() -> SectorFieldItem:
            row = await self._require_field(session, tenant_id, tender_id, field_id)
            if row.status == payload.status:
                return SectorFieldItem.model_validate(row)
            if row.status != "NEEDS_REVIEW":
                raise HTTPException(409, detail={"code": "SECTOR_FIELD_ALREADY_REVIEWED"})
            row.status = payload.status
            row.confirmed_by = actor_id
            row.confirmed_at = datetime.now(UTC)
            await self._record(
                session, tenant_id, tender_id, actor_id, "SECTOR_FIELD_REVIEWED", "tender_sector_field", row.id,
                {
                    "status": row.status, "document_version_id": str(row.document_version_id),
                    "page": row.page, "field": row.field, "value": str(row.value), "unit": row.unit,
                },
            )
            return SectorFieldItem.model_validate(row)

        return await self._once(
            session, tenant_id, tender_id, actor_id, key, f"{field_id}/review",
            payload.model_dump(), SectorFieldItem, apply,
        )

    async def source(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, field_id: UUID,
    ) -> SectorFieldSource:
        await set_tenant_context(session, tenant_id)
        row = await self._require_field(session, tenant_id, tender_id, field_id)
        version = await self._history.get_version(session, tenant_id, tender_id, row.document_version_id)
        if version is None:
            raise HTTPException(404, detail={"code": "SECTOR_FIELD_SOURCE_NOT_FOUND"})
        page = text_pages(version.extracted_text or "").get(row.page)
        if page is None or row.verbatim_quote not in page:
            raise HTTPException(404, detail={"code": "SECTOR_FIELD_SOURCE_NOT_FOUND"})
        return SectorFieldSource(document_name=version.document_name, page=row.page, text=page)

    async def _require_tender(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, *, lock: bool = False,
    ) -> None:
        if await self._history.get_tender(session, tenant_id, tender_id, lock=lock) is None:
            raise HTTPException(404, detail={"code": "TENDER_NOT_FOUND"})

    async def _require_field(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, field_id: UUID,
    ) -> TenderSectorField:
        row = await self._repository.get_field(session, tenant_id, tender_id, field_id)
        if row is None:
            raise HTTPException(404, detail={"code": "SECTOR_FIELD_NOT_FOUND"})
        return row

    async def _response(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> SectorFieldsResponse:
        rows = await self._repository.list_fields(session, tenant_id, tender_id)
        return SectorFieldsResponse(fields=[SectorFieldItem.model_validate(row) for row in rows])

    async def _once[Response: BaseModel](
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, actor_id: UUID, key: str,
        route: str, body: dict[str, Any], model: type[Response], action: Callable[[], Awaitable[Response]],
    ) -> Response:
        await set_tenant_context(session, tenant_id)
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(403, detail={"code": "UNKNOWN_ACTOR"})
        # Also serializes review/extraction with uploads and checks the cache after acquiring the lock.
        await self._require_tender(session, tenant_id, tender_id, lock=True)
        endpoint = f"POST:/api/v1/tenders/{tender_id}/sector-fields/{route}"
        digest = self._idempotency.compute_request_hash({"actor_id": str(actor_id), **body})
        cached = await self._idempotency.get_cached_response(session, tenant_id, key, endpoint, digest)
        if cached is not None:
            return model.model_validate(cached["body"])
        response = await action()
        await self._idempotency.save_response(session, tenant_id, key, endpoint, digest, 200, response.model_dump(mode="json"))
        await session.commit()
        return response

    async def _record(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, actor_id: UUID,
        event: str, entity_type: str, entity_id: UUID, payload: dict[str, Any],
    ) -> None:
        payload = {"entity_id": str(entity_id), "actor_id": str(actor_id), **payload}
        session.add(OutboxEvent(
            id=uuid4(), tenant_id=tenant_id, tender_id=tender_id, event_type=event, status="PENDING",
            payload_json=payload,
        ))
        await self._audit.append_audit_event(session, tenant_id, tender_id, actor_id, event, entity_type, entity_id, payload)
