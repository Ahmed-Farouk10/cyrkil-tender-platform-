"""Document version history: add a version, compare two versions' text, make one current, and send the sections that
depended on a changed file back for review.

Nothing is deleted. Making a version current flips the previous current version off and keeps it. Sections are only
sent for re-approval when the file's sha256 changes, and never when a document has no earlier current version.
"""

import asyncio
import hashlib
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import DocumentVersion, OutboxEvent
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.document_history.repository import DocumentHistoryRepository
from app.modules.document_history.rules import compare_texts, content_changed
from app.modules.document_history.schemas import (
    AddVersionRequest,
    AssignReviewerRequest,
    AssignReviewerResponse,
    CompareVersionsResponse,
    DiffLineItem,
    MakeCurrentResponse,
    StorageVersionRequest,
    VersionItem,
    VersionListResponse,
)
from app.modules.governance.repository import GovernanceRepository
from app.modules.items.documents import extract_document
from app.modules.items.service import ItemService
from app.modules.sector_fields.service import SectorFieldService

# Source recorded on a version whose file was uploaded rather than copied from an official source.
UPLOAD_SOURCE = "UPLOAD"


def _version_item(row: DocumentVersion) -> VersionItem:
    return VersionItem(
        id=row.id,
        document_name=row.document_name,
        version_number=row.version_number,
        sha256=row.sha256,
        source=row.source,
        change_note=row.change_note,
        has_text=row.extracted_text is not None,
        text_source=row.text_source,
        is_current=row.is_current,
        recorded_at=row.recorded_at,
        file_document_id=row.tender_document_id,
    )


class DocumentHistoryService:
    def __init__(
        self,
        repository: DocumentHistoryRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
        items: ItemService | None = None,
    ) -> None:
        self._repository = repository or DocumentHistoryRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()
        self._items = items or ItemService()
        self._sector_fields = SectorFieldService()

    async def add_version_from_upload(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        document_id: UUID,
        idempotency_key: str,
        filename: str,
        data: bytes,
        change_note: str,
    ) -> VersionItem:
        """Record a new version of the document that `document_id` belongs to, from an uploaded file.

        `document_id` is any version of that document. The sha256 and the text are computed here; the file is kept
        through the same store as tender document uploads, and the new version is not current until made so.
        """
        change_note = change_note.strip()
        if not change_note or len(change_note) > 500:
            raise HTTPException(status_code=422, detail="The change note must be between 1 and 500 characters.")
        filename = filename.replace("\\", "/").rsplit("/", 1)[-1].strip()[:200]
        extraction = await asyncio.to_thread(extract_document, filename, data)
        text, text_source = extraction.text, extraction.source
        sha256 = hashlib.sha256(data).hexdigest()
        endpoint = f"POST:/api/v1/tenders/{tender_id}/documents/{document_id}/versions"
        body = {"filename": filename, "sha256": sha256, "change_note": change_note}
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        await self._require_tender(session, tenant_id, tender_id, lock=True)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return VersionItem.model_validate(cached)

        chosen = await self._repository.get_version(session, tenant_id, tender_id, document_id)
        if chosen is None:
            raise HTTPException(status_code=404, detail="Document not found on this tender.")
        stored, _, _ = await self._items.store_document_file(
            session, tenant_id, actor_id, tender_id, filename, data, text, sha256, text_source
        )
        number = await self._repository.next_version_number(session, tenant_id, tender_id, chosen.document_name)
        row = await self._repository.add_version(
            session,
            tenant_id,
            tender_id,
            actor_id,
            {
                "document_name": chosen.document_name,
                "version_number": number,
                "sha256": sha256,
                "source": UPLOAD_SOURCE,
                "change_note": change_note,
                "extracted_text": text,
                "text_source": text_source,
                "tender_document_id": stored.id,
            },
        )
        await self._sector_fields.record_version(session, row, actor_id)
        result = _version_item(row)
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            "DOCUMENT_VERSION_RECORDED",
            "document_version",
            row.id,
            {"document_name": chosen.document_name, "version_number": number, "sha256": sha256, "file": "UPLOAD"},
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def add_version_from_storage(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        document_id: UUID,
        idempotency_key: str,
        payload: StorageVersionRequest,
    ) -> VersionItem:
        """Record a version from a file the browser put in storage. It is checked and read as ItemService does."""
        change_note = payload.change_note.strip()
        if not change_note or len(change_note) > 500:
            raise HTTPException(status_code=422, detail="The change note must be between 1 and 500 characters.")
        filename = payload.filename.replace("\\", "/").rsplit("/", 1)[-1].strip()[:200]
        data, extraction = await self._items.read_stored_upload(
            tenant_id, tender_id, payload.key, filename, payload.sha256
        )
        endpoint = f"POST:/api/v1/tenders/{tender_id}/documents/{document_id}/versions/from-storage"
        body = {"key": payload.key, "filename": filename, "sha256": payload.sha256, "change_note": change_note}
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        await self._require_tender(session, tenant_id, tender_id, lock=True)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return VersionItem.model_validate(cached)

        chosen = await self._repository.get_version(session, tenant_id, tender_id, document_id)
        if chosen is None:
            raise HTTPException(status_code=404, detail="Document not found on this tender.")
        stored, _, _ = await self._items.store_document_file(
            session, tenant_id, actor_id, tender_id, filename, data, extraction.text, payload.sha256,
            extraction.source, existing_key=payload.key,
        )
        number = await self._repository.next_version_number(session, tenant_id, tender_id, chosen.document_name)
        row = await self._repository.add_version(
            session,
            tenant_id,
            tender_id,
            actor_id,
            {
                "document_name": chosen.document_name,
                "version_number": number,
                "sha256": payload.sha256,
                "source": UPLOAD_SOURCE,
                "change_note": change_note,
                "extracted_text": extraction.text,
                "text_source": extraction.source,
                "tender_document_id": stored.id,
            },
        )
        await self._sector_fields.record_version(session, row, actor_id)
        result = _version_item(row)
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            "DOCUMENT_VERSION_RECORDED",
            "document_version",
            row.id,
            {"document_name": chosen.document_name, "version_number": number, "sha256": payload.sha256, "file": "UPLOAD"},
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def add_version(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: AddVersionRequest,
    ) -> VersionItem:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/document-versions"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        await self._require_tender(session, tenant_id, tender_id, lock=True)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return VersionItem.model_validate(cached)

        number = await self._repository.next_version_number(session, tenant_id, tender_id, payload.document_name)
        row = await self._repository.add_version(
            session,
            tenant_id,
            tender_id,
            actor_id,
            {
                "document_name": payload.document_name,
                "version_number": number,
                "sha256": payload.sha256,
                "source": payload.source,
                "change_note": payload.change_note,
                "extracted_text": payload.extracted_text,
            },
        )
        await self._sector_fields.record_version(session, row, actor_id)
        result = _version_item(row)
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            "DOCUMENT_VERSION_RECORDED",
            "document_version",
            row.id,
            {"document_name": payload.document_name, "version_number": number, "sha256": payload.sha256},
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def list_versions(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> VersionListResponse:
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        rows = await self._repository.list_versions(session, tenant_id, tender_id)
        return VersionListResponse(tender_id=tender_id, versions=[_version_item(row) for row in rows])

    async def compare(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        from_version_id: UUID,
        to_version_id: UUID,
    ) -> CompareVersionsResponse:
        """Deterministic line diff of two versions of the same document. Read-only."""
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        before = await self._require_version(session, tenant_id, tender_id, from_version_id)
        after = await self._require_version(session, tenant_id, tender_id, to_version_id)
        if before.document_name != after.document_name:
            raise HTTPException(status_code=422, detail="Versions belong to different documents.")
        if before.extracted_text is None or after.extracted_text is None:
            raise HTTPException(
                status_code=422,
                detail="One of these versions has no recorded text, so the two cannot be compared.",
            )
        diff = compare_texts(before.extracted_text, after.extracted_text)
        return CompareVersionsResponse(
            tender_id=tender_id,
            document_name=after.document_name,
            from_version=_version_item(before),
            to_version=_version_item(after),
            content_changed=content_changed(before.sha256, after.sha256),
            added=diff.added,
            removed=diff.removed,
            lines=[DiffLineItem(op=line.op, text=line.text) for line in diff.lines],
        )

    async def make_current(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        version_id: UUID,
        idempotency_key: str,
    ) -> MakeCurrentResponse:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/document-versions/{version_id}/make-current"
        request_hash = self._idempotency.compute_request_hash({})
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return MakeCurrentResponse.model_validate(cached)

        await self._require_tender(session, tenant_id, tender_id)
        target = await self._require_version(session, tenant_id, tender_id, version_id)
        previous = await self._repository.current_version(session, tenant_id, tender_id, target.document_name)
        if previous is not None and previous.id == target.id:
            result = MakeCurrentResponse(version=_version_item(target), reapproval_required_sections=[])
            await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
            await session.commit()
            return result

        reapproval: list[str] = []
        if previous is not None:
            previous.is_current = False
            await session.flush()  # the partial unique index allows one current version: switch off before on
        target.is_current = True
        await session.flush()
        if previous is not None and content_changed(previous.sha256, target.sha256):
            reapproval = await self._repository.mark_approved_sections_for_reapproval(session, tenant_id, tender_id)

        result = MakeCurrentResponse(version=_version_item(target), reapproval_required_sections=reapproval)
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            "DOCUMENT_VERSION_MADE_CURRENT",
            "document_version",
            target.id,
            {
                "document_name": target.document_name,
                "version_number": target.version_number,
                "previous_version_id": str(previous.id) if previous is not None else None,
                "reapproval_required_sections": reapproval,
            },
        )
        for key in reapproval:
            self._queue_reapproval(session, tenant_id, tender_id, key)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def assign_reviewer(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        section_key: str,
        idempotency_key: str,
        payload: AssignReviewerRequest,
    ) -> AssignReviewerResponse:
        """Set who reviews a section. The reviewer must be a user of this tenant with a stored role."""
        endpoint = f"PUT:/api/v1/tenders/{tender_id}/bid-sections/{section_key}/reviewer"
        request_hash = self._idempotency.compute_request_hash(payload.model_dump(mode="json"))
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return AssignReviewerResponse.model_validate(cached)
        await self._require_tender(session, tenant_id, tender_id)
        section = await self._repository.get_section(session, tenant_id, tender_id, section_key)
        if section is None:
            raise HTTPException(status_code=404, detail="Bid section not found on this tender.")
        if await self._users.get_user_role(session, tenant_id, payload.reviewer_id) is None:
            raise HTTPException(status_code=422, detail="Reviewer must be a validated user of this tenant.")
        section.assigned_reviewer_id = payload.reviewer_id
        await session.flush()
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            "BID_SECTION_REVIEWER_ASSIGNED",
            "bid_section",
            section.id,
            {"section_key": section_key, "reviewer_id": str(payload.reviewer_id)},
        )
        result = AssignReviewerResponse(section_key=section_key, assigned_reviewer_id=payload.reviewer_id)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def _require_tender(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, *, lock: bool = False,
    ) -> None:
        if await self._repository.get_tender(session, tenant_id, tender_id, lock=lock) is None:
            raise HTTPException(status_code=404, detail="Tender not found.")

    async def _require_version(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, version_id: UUID) -> DocumentVersion:
        row = await self._repository.get_version(session, tenant_id, tender_id, version_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Document version not found on this tender.")
        return row

    async def _authorize(self, session: AsyncSession, tenant_id: UUID, actor_id: UUID) -> None:
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})

    async def _cached(
        self, session: AsyncSession, tenant_id: UUID, idempotency_key: str, endpoint: str, request_hash: str
    ) -> dict[str, Any] | None:
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        return cached["body"] if cached is not None else None

    async def _save_response(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        idempotency_key: str,
        endpoint: str,
        request_hash: str,
        body: dict[str, Any],
    ) -> None:
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=body,
        )

    def _queue_reapproval(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, section_key: str) -> None:
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender_id,
                event_type="BID_SECTION_NEEDS_REAPPROVAL",
                payload_json={"section_key": section_key},
                status="PENDING",
                scheduled_for_utc=datetime.now(UTC),
            )
        )

    async def _record(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        action: str,
        entity_type: str,
        entity_id: UUID,
        payload: dict[str, Any],
    ) -> None:
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            payload={"entity_id": str(entity_id), **payload},
        )
