"""FastAPI router for supplier comparison endpoints."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.suppliers.service import (
    AddSupplierRequest,
    AddSupplierResponse,
    SupplierComparisonResponse,
    SupplierService,
)

router = APIRouter(prefix="/api/v1/tenders", tags=["suppliers"])
_service = SupplierService()


@router.get("/{tender_id}/suppliers/compare", response_model=SupplierComparisonResponse)
async def compare_suppliers(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> SupplierComparisonResponse:
    """Compare supplier evaluations, certificates, sanctions status, and landed costs."""
    return await _service.compare_suppliers(
        session=session,
        tenant_id=x_tenant_id,
        tender_id=tender_id,
    )


@router.post(
    "/{tender_id}/suppliers",
    response_model=AddSupplierResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_supplier(
    tender_id: UUID,
    payload: AddSupplierRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> AddSupplierResponse:
    """Qualify and add a supplier evaluation to the tender's active version."""
    return await _service.add_supplier_evaluation_idempotent(
        session=session,
        tenant_id=x_tenant_id,
        actor_id=x_actor_id,
        idempotency_key=idempotency_key,
        tender_id=tender_id,
        payload=payload,
    )
