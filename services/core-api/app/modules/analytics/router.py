"""HTTP route of the imported-data analytics. No logic here: delegates to ImportedAnalyticsService."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.analytics.schemas import ImportedAnalyticsResponse
from app.modules.analytics.service import ImportedAnalyticsService

router = APIRouter(prefix="/api/v1/analytics", tags=["analytics"])
_service = ImportedAnalyticsService()


@router.get("/imported", response_model=ImportedAnalyticsResponse, response_model_by_alias=True)
async def get_imported_analytics(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> ImportedAnalyticsResponse:
    """Demand, quantity ranges, requested vs awarded and competitors from imported and official data only."""
    return await _service.summary(session, x_tenant_id)
