"""FastAPI router for tender items and uploaded tender documents."""

from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.items.documents import MAX_UPLOAD_BYTES, reject
from app.modules.items.service import (
    ConfirmItemRequest,
    DocumentUploadResponse,
    FromStorageRequest,
    HsProposalRequest,
    ItemDTO,
    ItemService,
    StoreItemsRequest,
    StoreItemsResponse,
    TenderItemsResponse,
    UploadCapability,
    UploadUrlRequest,
    UploadUrlResponse,
)

router = APIRouter(prefix="/api/v1/tenders", tags=["items"])
_service = ItemService()


@router.get("/{tender_id}/items", response_model=TenderItemsResponse)
async def list_items(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> TenderItemsResponse:
    """Items of the current version, with citations and per-supplier compliance."""
    return await _service.list_items(session, x_tenant_id, tender_id)


@router.post("/{tender_id}/documents", response_model=DocumentUploadResponse)
async def upload_document(
    tender_id: UUID,
    request: Request,
    filename: str = Query(..., min_length=1, max_length=300),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> DocumentUploadResponse:
    """Store a user-uploaded PDF, DOCX, TXT, PNG or JPG tender document; the request body is the file itself."""
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_UPLOAD_BYTES:
            raise reject(413, "DOCUMENT_TOO_LARGE", "The file is larger than 4 MB.")
    return await _service.upload_document(
        session, x_tenant_id, x_actor_id, tender_id, idempotency_key, filename, bytes(data)
    )


@router.get("/{tender_id}/documents/upload-capability", response_model=UploadCapability)
async def upload_capability(tender_id: UUID) -> UploadCapability:
    """The largest file this server takes directly, and the largest it takes through storage (null when none)."""
    return _service.upload_capability()


@router.post("/{tender_id}/documents/upload-url", response_model=UploadUrlResponse)
async def issue_upload_url(
    tender_id: UUID,
    payload: UploadUrlRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> UploadUrlResponse:
    """A signed URL the browser PUTs the file to, straight into storage. The file never passes through this API."""
    return await _service.issue_upload_url(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.post("/{tender_id}/documents/from-storage", response_model=DocumentUploadResponse)
async def upload_from_storage(
    tender_id: UUID,
    payload: FromStorageRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> DocumentUploadResponse:
    """Check and read a file the browser put in storage with upload-url, then store it as a tender document."""
    return await _service.upload_from_storage(
        session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload
    )


@router.get("/{tender_id}/documents/{document_id}/file")
async def download_document(
    tender_id: UUID,
    document_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> Response:
    """The original file as uploaded, served as a download; a document of another tenant is not found."""
    stored = await _service.download_document(session, x_tenant_id, tender_id, document_id)
    return Response(
        content=stored.data,
        media_type=stored.content_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(stored.filename)}",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
        },
    )


@router.post("/{tender_id}/documents/{document_id}/items", response_model=StoreItemsResponse)
async def store_extracted_items(
    tender_id: UUID,
    document_id: UUID,
    payload: StoreItemsRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> StoreItemsResponse:
    """Store items proposed from a document; every citation is checked against the stored text."""
    return await _service.store_extracted_items(
        session, x_tenant_id, x_actor_id, tender_id, document_id, idempotency_key, payload
    )


@router.post("/{tender_id}/items/{item_id}/match", response_model=ItemDTO)
async def store_hs_proposal(
    tender_id: UUID,
    item_id: UUID,
    payload: HsProposalRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> ItemDTO:
    """Record an HS code proposal; it stays NEEDS_REVIEW until a person confirms the item."""
    return await _service.store_hs_proposal(session, x_tenant_id, x_actor_id, tender_id, item_id, idempotency_key, payload)


@router.post("/{tender_id}/items/{item_id}/confirm", response_model=ItemDTO)
async def confirm_item(
    tender_id: UUID,
    item_id: UUID,
    payload: ConfirmItemRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> ItemDTO:
    """A person confirms one item; its cited certificates then apply to suppliers."""
    return await _service.confirm_item(session, x_tenant_id, x_actor_id, tender_id, item_id, idempotency_key, payload)
