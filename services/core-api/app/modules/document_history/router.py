"""HTTP routes of document version history and section re-review. No logic here: delegates to DocumentHistoryService."""

from urllib.parse import unquote
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.document_history.service import DocumentHistoryService
from app.modules.items.documents import MAX_UPLOAD_BYTES, reject
from app.modules.document_history.schemas import (
    StorageVersionRequest,
    AddVersionRequest,
    AssignReviewerRequest,
    AssignReviewerResponse,
    CompareVersionsResponse,
    MakeCurrentResponse,
    VersionItem,
    VersionListResponse,
)
from app.modules.document_history.service import DocumentHistoryService

router = APIRouter(tags=["document-history"])
_service = DocumentHistoryService()


@router.post("/api/v1/tenders/{tender_id}/document-versions", response_model=VersionItem)
async def add_document_version(
    tender_id: UUID,
    payload: AddVersionRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> VersionItem:
    """Record a new version of a document: its date, source, change note, sha256 and text. Not current until made so."""
    return await _service.add_version(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.post("/api/v1/tenders/{tender_id}/documents/{document_id}/versions", response_model=VersionItem)
async def add_document_version_from_upload(
    tender_id: UUID,
    document_id: UUID,
    request: Request,
    filename: str = Query(..., min_length=1, max_length=300),
    x_change_note: str = Header(default="", max_length=2000, alias="X-Change-Note"),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> VersionItem:
    """Record the uploaded file as the next version of a document. The request body is the file itself.

    The change note travels percent-encoded in X-Change-Note so it never lands in the URL. The sha256 is computed here.
    """
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_UPLOAD_BYTES:
            raise reject(413, "DOCUMENT_TOO_LARGE", "The file is larger than 4 MB.")
    return await _service.add_version_from_upload(
        session,
        x_tenant_id,
        x_actor_id,
        tender_id,
        document_id,
        idempotency_key,
        filename,
        bytes(data),
        unquote(x_change_note),
    )


@router.post("/api/v1/tenders/{tender_id}/documents/{document_id}/versions/from-storage", response_model=VersionItem)
async def add_document_version_from_storage(
    tender_id: UUID,
    document_id: UUID,
    payload: StorageVersionRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> VersionItem:
    """Record a file the browser put in storage with upload-url as the next version of a document."""
    return await _service.add_version_from_storage(
        session, x_tenant_id, x_actor_id, tender_id, document_id, idempotency_key, payload
    )


@router.get("/api/v1/tenders/{tender_id}/document-versions", response_model=VersionListResponse)
async def list_document_versions(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> VersionListResponse:
    return await _service.list_versions(session, x_tenant_id, tender_id)


@router.get("/api/v1/tenders/{tender_id}/document-versions/compare", response_model=CompareVersionsResponse)
async def compare_document_versions(
    tender_id: UUID,
    from_version_id: UUID = Query(...),
    to_version_id: UUID = Query(...),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> CompareVersionsResponse:
    """Line diff between two versions of the same document. Deterministic; no model."""
    return await _service.compare(session, x_tenant_id, tender_id, from_version_id, to_version_id)


@router.post("/api/v1/tenders/{tender_id}/document-versions/{version_id}/make-current", response_model=MakeCurrentResponse)
async def make_document_version_current(
    tender_id: UUID,
    version_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> MakeCurrentResponse:
    """Make a version current. The previous current version is kept. A changed file sends approved sections for review."""
    return await _service.make_current(session, x_tenant_id, x_actor_id, tender_id, version_id, idempotency_key)


@router.put("/api/v1/tenders/{tender_id}/bid-sections/{section_key}/reviewer", response_model=AssignReviewerResponse)
async def assign_section_reviewer(
    tender_id: UUID,
    section_key: str,
    payload: AssignReviewerRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> AssignReviewerResponse:
    """Assign a validated tenant user to review a bid section."""
    return await _service.assign_reviewer(
        session, x_tenant_id, x_actor_id, tender_id, section_key, idempotency_key, payload
    )
