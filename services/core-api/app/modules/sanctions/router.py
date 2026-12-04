"""Sanctions HTTP contracts. Data access and decisions live in the service."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.alerts.router import require_dispatch_token
from app.modules.sanctions.refresh import refresh_lists
from app.modules.sanctions.schemas import ListStatuses, ReviewRequest, Screening, ScreeningRecord, SubjectType
from app.modules.sanctions.service import SanctionsService

router = APIRouter(prefix="/api/v1", tags=["sanctions"])
_service = SanctionsService()


@router.get("/sanctions/lists", response_model=ListStatuses)
async def list_status(session: AsyncSession = Depends(get_db_session)) -> ListStatuses:
    return await _service.sources(session)


@router.get("/sanctions/{subject_type}/{subject_id}", response_model=ScreeningRecord | None)
async def latest_screening(
    subject_type: SubjectType,
    subject_id: UUID,
    tenant_id: UUID = Header(alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> ScreeningRecord | None:
    return await _service.latest(session, tenant_id, subject_type, subject_id)


@router.post("/sanctions/{subject_type}/{subject_id}", response_model=ScreeningRecord)
async def screen_subject(
    subject_type: SubjectType,
    subject_id: UUID,
    tenant_id: UUID = Header(alias="X-Tenant-ID"),
    actor_id: UUID = Header(alias="X-Actor-ID"),
    key: str = Header(alias="Idempotency-Key", min_length=1, max_length=200),
    session: AsyncSession = Depends(get_db_session),
) -> ScreeningRecord:
    return await _service.mutate(session, tenant_id, actor_id, subject_type, subject_id, key)


@router.post("/sanctions/{subject_type}/{subject_id}/review", response_model=ScreeningRecord)
async def review_screening(
    subject_type: SubjectType,
    subject_id: UUID,
    review: ReviewRequest,
    tenant_id: UUID = Header(alias="X-Tenant-ID"),
    actor_id: UUID = Header(alias="X-Actor-ID"),
    key: str = Header(alias="Idempotency-Key", min_length=1, max_length=200),
    session: AsyncSession = Depends(get_db_session),
) -> ScreeningRecord:
    return await _service.mutate(session, tenant_id, actor_id, subject_type, subject_id, key, review)


@router.post("/internal/sanctions/refresh", response_model=ListStatuses, dependencies=[Depends(require_dispatch_token)])
async def refresh_sanctions(
    key: str = Header(alias="Idempotency-Key", min_length=1, max_length=200),
    session: AsyncSession = Depends(get_db_session),
) -> ListStatuses:
    await refresh_lists(key)
    return await _service.sources(session)


@router.get("/internal/sanctions/lookup", response_model=Screening)
async def lookup_sanctions(
    name: str = Query(min_length=1, max_length=500),
    session: AsyncSession = Depends(get_db_session),
) -> Screening:
    """Read-only lookup against global reference data for the MCP server."""
    return await _service.screen_name(session, name)
