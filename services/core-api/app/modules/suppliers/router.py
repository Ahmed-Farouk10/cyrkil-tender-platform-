"""FastAPI router for supplier comparison endpoints."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.suppliers.service import SupplierComparisonResponse, SupplierService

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
