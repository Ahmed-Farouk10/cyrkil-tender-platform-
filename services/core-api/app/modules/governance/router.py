"""FastAPI router for bid governance state machine and export gate."""

from uuid import UUID

from fastapi import APIRouter, Body, Depends, Header
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.governance.service import (
    BidExportRequest,
    BidSectionListResponse,
    GovernanceService,
    TransitionSectionRequest,
)

router = APIRouter(prefix="/api/v1/tenders", tags=["governance"])
_service = GovernanceService()


@router.get("/{tender_id}/bid-sections", response_model=BidSectionListResponse)
async def list_bid_sections(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> BidSectionListResponse:
    """List all bid sections for a tender with assigned reviewer names."""
    return await _service.list_bid_sections(
        session=session,
        tenant_id=x_tenant_id,
        tender_id=tender_id,
    )


@router.post("/{tender_id}/bid-sections/{section_id}/transition")
async def transition_bid_section(
    tender_id: UUID,
    section_id: UUID,
    payload: TransitionSectionRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> JSONResponse:
    """Transition a bid section with optimistic locking and audit logging."""
    status_code, body = await _service.transition_section(
        session=session,
        tenant_id=x_tenant_id,
        actor_id=x_actor_id,
        tender_id=tender_id,
        section_id=section_id,
        idempotency_key=idempotency_key,
        payload=payload,
    )
    return JSONResponse(status_code=status_code, content=body)


@router.post("/{tender_id}/bids/export")
async def export_bid_package(
    tender_id: UUID,
    payload: BidExportRequest = Body(default_factory=BidExportRequest),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> JSONResponse:
    """Export final submittable bid package or generate non-submittable draft preview."""
    status_code, body = await _service.export_bid(
        session=session,
        tenant_id=x_tenant_id,
        actor_id=x_actor_id,
        tender_id=tender_id,
        idempotency_key=idempotency_key,
        payload=payload,
    )
    return JSONResponse(status_code=status_code, content=body)
