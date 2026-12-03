"""HTTP routes of document version history and section re-review. No logic here: delegates to DocumentHistoryService."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.document_history.schemas import (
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
