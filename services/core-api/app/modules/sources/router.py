"""Source status: an internal write for the web server, a read for the coverage view."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.alerts.router import require_dispatch_token
from app.modules.sources.service import SourceOutcome, SourceStatusItem, SourceStatusService

router = APIRouter(prefix="/api/v1", tags=["sources"])
_service = SourceStatusService()


class RecordOutcomesRequest(BaseModel):
    outcomes: list[SourceOutcome] = Field(..., min_length=1, max_length=20)


class RecordOutcomesResponse(BaseModel):
    recorded: int


class SourceStatusResponse(BaseModel):
    items: list[SourceStatusItem]


@router.post(
    "/internal/sources/status",
    response_model=RecordOutcomesResponse,
    dependencies=[Depends(require_dispatch_token)],
)
async def record_source_outcomes(
    payload: RecordOutcomesRequest, session: AsyncSession = Depends(get_db_session)
) -> RecordOutcomesResponse:
    """Record whether each official source answered the last search or refresh."""
    return RecordOutcomesResponse(recorded=await _service.record(session, payload.outcomes))


@router.get("/sources/status", response_model=SourceStatusResponse)
async def list_source_status(session: AsyncSession = Depends(get_db_session)) -> SourceStatusResponse:
    """Last success and last error per official source."""
    return SourceStatusResponse(items=await _service.list_all(session))
