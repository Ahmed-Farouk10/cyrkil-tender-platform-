"""Technical figures for a tender."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.sector_fields.schemas import (
    SectorFieldItem,
    SectorFieldReview,
    SectorFieldsResponse,
    SectorFieldSource,
)
from app.modules.sector_fields.service import SectorFieldService

router = APIRouter(prefix="/api/v1/tenders/{tender_id}/sector-fields", tags=["sector-fields"])
_service = SectorFieldService()
Tenant = Annotated[UUID, Header(alias="X-Tenant-ID")]
Actor = Annotated[UUID, Header(alias="X-Actor-ID")]
Key = Annotated[str, Header(alias="Idempotency-Key", min_length=1)]
Session = Annotated[AsyncSession, Depends(get_db_session)]


@router.get("")
async def list_sector_fields(tender_id: UUID, x_tenant_id: Tenant, session: Session) -> SectorFieldsResponse:
    return await _service.list_fields(session, x_tenant_id, tender_id)


@router.post("/extract")
async def extract_sector_fields(
    tender_id: UUID, x_tenant_id: Tenant, x_actor_id: Actor, idempotency_key: Key, session: Session,
) -> SectorFieldsResponse:
    return await _service.extract(session, x_tenant_id, tender_id, x_actor_id, idempotency_key)


@router.post("/{field_id}/review")
async def review_sector_field(
    tender_id: UUID, field_id: UUID, payload: SectorFieldReview,
    x_tenant_id: Tenant, x_actor_id: Actor, idempotency_key: Key, session: Session,
) -> SectorFieldItem:
    return await _service.review(session, x_tenant_id, tender_id, x_actor_id, idempotency_key, field_id, payload)


@router.get("/{field_id}/source")
async def get_sector_field_source(
    tender_id: UUID, field_id: UUID, x_tenant_id: Tenant, session: Session,
) -> SectorFieldSource:
    return await _service.source(session, x_tenant_id, tender_id, field_id)
