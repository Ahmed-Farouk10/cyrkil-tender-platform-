"""FastAPI router for addendum ingestion and structured tender version diffing."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.diff.service import (
    AddendumIngestRequest,
    DiffService,
    TenderDiffResponse,
)

router = APIRouter(prefix="/api/v1/tenders", tags=["diff"])
_service = DiffService()


@router.post("/{tender_id}/addenda/ingest")
async def ingest_addendum(
    tender_id: UUID,
    payload: AddendumIngestRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> JSONResponse:
    """Ingest an official addendum atomically and propagate impact across all modules."""
    status_code, body = await _service.ingest_addendum(
        session=session,
        tenant_id=x_tenant_id,
        actor_id=x_actor_id,
        tender_id=tender_id,
        idempotency_key=idempotency_key,
        payload=payload,
    )
    return JSONResponse(status_code=status_code, content=body)


@router.get("/{tender_id}/diff", response_model=TenderDiffResponse)
async def get_tender_diff(
    tender_id: UUID,
    from_version: int = Query(1, ge=1),
    to_version: int = Query(2, ge=1),
    user_timezone: str = Query("UTC"),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> TenderDiffResponse:
    """Return structured clause, BOQ, supplier, deadline, and section diff between versions."""
    return await _service.get_version_diff(
        session=session,
        tenant_id=x_tenant_id,
        tender_id=tender_id,
        from_version=from_version,
        to_version=to_version,
        user_timezone=user_timezone,
    )
