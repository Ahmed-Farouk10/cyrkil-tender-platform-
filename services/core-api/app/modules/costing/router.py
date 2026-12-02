"""FastAPI router for landed cost calculation endpoints."""

from uuid import UUID

from fastapi import APIRouter, Header

from app.modules.costing.service import (
    LandedCostCalculateRequest,
    LandedCostCalculateResponse,
    LandedCostService,
)

router = APIRouter(prefix="/api/v1/tenders", tags=["costing"])
_service = LandedCostService()


@router.post("/{tender_id}/landed-cost/calculate", response_model=LandedCostCalculateResponse)
async def calculate_landed_cost(
    tender_id: UUID,
    payload: LandedCostCalculateRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
) -> LandedCostCalculateResponse:
    """Calculate itemized landed cost breakdown using exact Decimal arithmetic."""
    return _service.calculate(
        tenant_id=x_tenant_id,
        tender_id=tender_id,
        payload=payload,
    )
