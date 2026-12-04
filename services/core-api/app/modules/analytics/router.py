"""HTTP route of the imported-data analytics. No logic here: delegates to ImportedAnalyticsService."""

from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.analytics.schemas import ImportedAnalyticsResponse, MarketShareResponse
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


@router.get("/market-share", response_model=MarketShareResponse, response_model_by_alias=True)
async def get_market_share(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    buyer: str | None = Query(default=None, max_length=300),
    cpv_division: str | None = Query(default=None, pattern=r"^\d{2}$"),
    country: str | None = Query(default=None, pattern=r"^[A-Za-z]{2}$"),
    from_date: date | None = Query(default=None, alias="from"),
    to_date: date | None = Query(default=None, alias="to"),
    session: AsyncSession = Depends(get_db_session),
) -> MarketShareResponse:
    """Who won the imported official awards: share by count, and share of the value per currency. Never converted."""
    return await _service.market_share(
        session,
        x_tenant_id,
        buyer=buyer,
        cpv_division=cpv_division,
        country=country,
        from_date=from_date,
        to_date=to_date,
    )
