"""HTTP routes of supplier qualification and consortium coverage. No logic here: delegates to QualificationService."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.supplier_qualification.schemas import (
    AddDocumentRequest,
    ConsortiumCoverageResponse,
    DocumentItem,
    QualificationFile,
    UpdateQualificationRequest,
)
from app.modules.supplier_qualification.service import QualificationService

router = APIRouter(tags=["supplier-qualification"])
_service = QualificationService()


@router.get("/api/v1/suppliers/{supplier_id}/qualification", response_model=QualificationFile)
async def get_qualification_file(
    supplier_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> QualificationFile:
    """The supplier's qualification file: type, status of each fact, and its documents."""
    return await _service.get_file(session, x_tenant_id, supplier_id)


@router.put("/api/v1/suppliers/{supplier_id}/qualification", response_model=QualificationFile)
async def update_qualification_facts(
    supplier_id: UUID,
    payload: UpdateQualificationRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> QualificationFile:
    """Set the supplier's type and the status of its capacity, quantity and lead time."""
    return await _service.update_facts(session, x_tenant_id, x_actor_id, supplier_id, idempotency_key, payload)


@router.post("/api/v1/suppliers/{supplier_id}/documents", response_model=DocumentItem)
async def add_qualification_document(
    supplier_id: UUID,
    payload: AddDocumentRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> DocumentItem:
    """Add a document to the file; expiry alerts at 90, 60 and 30 days are queued in the outbox."""
    return await _service.add_document(session, x_tenant_id, x_actor_id, supplier_id, idempotency_key, payload)


@router.get("/api/v1/tenders/{tender_id}/consortium-coverage", response_model=ConsortiumCoverageResponse)
async def get_consortium_coverage(
    tender_id: UUID,
    supplier_id: list[UUID] = Query(..., min_length=1, max_length=10),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> ConsortiumCoverageResponse:
    """Which chosen suppliers cover each item of the tender with the certificates it requires, and what is missing."""
    return await _service.consortium(session, x_tenant_id, tender_id, supplier_id)
