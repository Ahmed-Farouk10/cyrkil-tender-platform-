"""FastAPI router for bid readiness and buyer enquiry endpoints."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.readiness.service import (
    BidReadinessResponse,
    CreateEnquiryRequest,
    CreateEnquiryResponse,
    EnquiryListResponse,
    ReadinessService,
)

router = APIRouter(prefix="/api/v1/tenders", tags=["readiness"])
_service = ReadinessService()


@router.get("/{tender_id}/bid-readiness", response_model=BidReadinessResponse)
async def get_bid_readiness(
    tender_id: UUID,
    user_timezone: str | None = Query(
        default=None,
        description="Optional user local IANA timezone (defaults to tenant default_timezone)",
    ),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> BidReadinessResponse:
    """Aggregate the Bid / No-Bid Readiness Card for the tender."""
    return await _service.get_bid_readiness(
        session=session,
        tenant_id=x_tenant_id,
        tender_id=tender_id,
        user_timezone=user_timezone,
    )


@router.post(
    "/{tender_id}/enquiries",
    response_model=CreateEnquiryResponse,
    status_code=201,
)
async def create_enquiry(
    tender_id: UUID,
    payload: CreateEnquiryRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> JSONResponse:
    """Draft a buyer clarification enquiry (requires human approval, never auto-submitted)."""
    status_code, body = await _service.create_enquiry(
        session=session,
        tenant_id=x_tenant_id,
        actor_id=x_actor_id,
        tender_id=tender_id,
        idempotency_key=idempotency_key,
        payload=payload,
    )
    return JSONResponse(status_code=status_code, content=body)


@router.get("/{tender_id}/enquiries", response_model=EnquiryListResponse)
async def list_enquiries(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> EnquiryListResponse:
    """List saved buyer clarification enquiry drafts for a tender."""
    return await _service.list_enquiries(
        session=session,
        tenant_id=x_tenant_id,
        tender_id=tender_id,
    )
