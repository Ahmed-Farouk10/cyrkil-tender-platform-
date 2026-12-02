"""FastAPI router for tender search endpoints."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.tenders.service import TenderSearchResponse, TenderService

router = APIRouter(prefix="/api/v1/tenders", tags=["tenders"])
_service = TenderService()


@router.get("/search", response_model=TenderSearchResponse)
async def search_tenders(
    q: str = Query(..., min_length=1, description="Full-text search query"),
    limit: int = Query(20, ge=1, le=100),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> TenderSearchResponse:
    """Search tenders and clauses for the authenticated tenant."""
    return await _service.search_tenders(
        session=session,
        tenant_id=x_tenant_id,
        query=q,
        limit=limit,
    )
