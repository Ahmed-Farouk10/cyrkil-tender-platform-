"""Read-only network HTTP contract; all querying and aggregation live below the router."""

from uuid import UUID
from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession
from app.db.session import get_db_session
from app.modules.network.schemas import (
    CountryCountsResponse,
    NetworkDetail,
    NetworkResponse,
)
from app.modules.network.service import NetworkService

router = APIRouter(prefix="/api/v1/network", tags=["network"])
service = NetworkService()


@router.get("/countries", response_model=CountryCountsResponse)
async def country_counts(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
):
    return await service.country_counts(session, x_tenant_id)


@router.get("", response_model=NetworkResponse)
async def network(
    buyer: str | None = Query(None, max_length=200),
    country: str | None = Query(None, pattern="^[A-Z]{2}$"),
    cpv: str | None = Query(None, pattern="^[0-9]{2}$"),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
):
    return await service.read(session, x_tenant_id, buyer, country, cpv)


@router.get("/nodes/{node_id}", response_model=NetworkDetail)
async def detail(
    node_id: str,
    buyer: str | None = Query(None, max_length=200),
    country: str | None = Query(None, pattern="^[A-Z]{2}$"),
    cpv: str | None = Query(None, pattern="^[0-9]{2}$"),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
):
    return await service.read(session, x_tenant_id, buyer, country, cpv, node_id)
