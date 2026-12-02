"""FastAPI router for local partner scoring endpoints."""

from uuid import UUID

from fastapi import APIRouter, Body, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.partners.service import PartnerScoreRequest, PartnerScoreResponse, PartnerService

router = APIRouter(prefix="/api/v1/tenders", tags=["partners"])
_service = PartnerService()


@router.get("/{tender_id}/partners/score", response_model=PartnerScoreResponse)
async def get_partner_scores(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> PartnerScoreResponse:
    """Evaluate and rank local partners using default Stage 2 weights."""
    return await _service.score_partners(
        session=session,
        tenant_id=x_tenant_id,
        tender_id=tender_id,
        request=None,
    )


@router.post("/{tender_id}/partners/score", response_model=PartnerScoreResponse)
async def score_partners(
    tender_id: UUID,
    request: PartnerScoreRequest | None = Body(default=None),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> PartnerScoreResponse:
    """Evaluate and rank local partners with optional dimension inputs and weights."""
    return await _service.score_partners(
        session=session,
        tenant_id=x_tenant_id,
        tender_id=tender_id,
        request=request,
    )
