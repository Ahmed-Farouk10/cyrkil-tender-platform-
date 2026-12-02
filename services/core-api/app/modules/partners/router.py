"""FastAPI router for local partner scoring endpoints."""

from uuid import UUID

from fastapi import APIRouter, Body, Depends, Header, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.partners.service import (
    AddPartnerRequest,
    AddPartnerResponse,
    PartnerScoreRequest,
    PartnerScoreResponse,
    PartnerService,
)

router = APIRouter(prefix="/api/v1/tenders", tags=["partners"])
_service = PartnerService()


@router.post(
    "/{tender_id}/partners",
    response_model=AddPartnerResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_partner(
    tender_id: UUID,
    payload: AddPartnerRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> AddPartnerResponse:
    """Add a local partner to the tender and score it deterministically."""
    return await _service.add_partner_idempotent(
        session=session,
        tenant_id=x_tenant_id,
        actor_id=x_actor_id,
        idempotency_key=idempotency_key,
        tender_id=tender_id,
        payload=payload,
    )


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
