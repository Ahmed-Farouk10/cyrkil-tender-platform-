"""HTTP routes of supply options, origin eligibility and the requirements checklist. No logic here."""

from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Path, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.shipping_requirements.schemas import (
    CheckRequirementRequest,
    CreateRequirementRequest,
    CreateSupplyOptionRequest,
    OriginEligibilityItem,
    OriginEligibilityRequest,
    RequirementItem,
    RequirementsResponse,
    SupplyOptionItem,
    SupplyOptionsResponse,
    UpdateRouteRequest,
)
from app.modules.shipping_requirements.service import ShippingRequirementsService

router = APIRouter(tags=["shipping-requirements"])
_service = ShippingRequirementsService()


@router.post("/api/v1/tenders/{tender_id}/supply-options", response_model=SupplyOptionItem)
async def create_supply_option(
    tender_id: UUID,
    payload: CreateSupplyOptionRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> SupplyOptionItem:
    """Record a supply option with its entered cost lines. Estimates are labelled by basis."""
    return await _service.create_option(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.get("/api/v1/tenders/{tender_id}/supply-options", response_model=SupplyOptionsResponse)
async def list_supply_options(
    tender_id: UUID,
    required_by: date | None = Query(default=None, description="Date the goods are needed by, as you enter it."),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> SupplyOptionsResponse:
    """Options ranked by landed total among eligible origins, with arrival checked against required_by."""
    return await _service.list_options(session, x_tenant_id, tender_id, required_by)


@router.put("/api/v1/tenders/{tender_id}/origin-eligibility/{country}", response_model=OriginEligibilityItem)
async def record_origin_eligibility(
    tender_id: UUID,
    payload: OriginEligibilityRequest,
    country: str = Path(pattern=r"^[A-Z]{2}$"),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> OriginEligibilityItem:
    """Record whether goods from a country are eligible, with the note it was taken from."""
    return await _service.record_origin(session, x_tenant_id, x_actor_id, tender_id, country, idempotency_key, payload)


@router.get("/api/v1/tenders/{tender_id}/origin-eligibility", response_model=list[OriginEligibilityItem])
async def list_origin_eligibility(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> list[OriginEligibilityItem]:
    return await _service.list_origin(session, x_tenant_id, tender_id)


@router.get("/api/v1/tenders/{tender_id}/requirements", response_model=RequirementsResponse)
async def list_requirements(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> RequirementsResponse:
    """The checklist, each item flagged needs_review when never checked or checked over 90 days ago."""
    return await _service.list_requirements(session, x_tenant_id, tender_id)


@router.post("/api/v1/tenders/{tender_id}/requirements", response_model=RequirementItem)
async def create_requirement(
    tender_id: UUID,
    payload: CreateRequirementRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> RequirementItem:
    return await _service.create_requirement(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.post("/api/v1/tenders/{tender_id}/requirements/{requirement_id}/check", response_model=RequirementItem)
async def check_requirement(
    tender_id: UUID,
    requirement_id: UUID,
    payload: CheckRequirementRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> RequirementItem:
    """Record a manual check of one requirement against its official page."""
    return await _service.check_requirement(
        session, x_tenant_id, x_actor_id, tender_id, requirement_id, idempotency_key, payload
    )


@router.put("/api/v1/tenders/{tender_id}/supply-options/{option_id}/route", response_model=SupplyOptionItem)
async def replace_supply_route(
    tender_id: UUID,
    option_id: UUID,
    payload: UpdateRouteRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> SupplyOptionItem:
    """Replace the route legs of one option and record how its customs treatment was read."""
    return await _service.replace_route(session, x_tenant_id, x_actor_id, tender_id, option_id, idempotency_key, payload)
