"""HTTP routes of saved searches. No logic here: each handler delegates to SavedSearchService."""

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.alerts.router import require_dispatch_token
from app.modules.saved_searches.schemas import (
    CreateSavedSearchRequest,
    DeleteSavedSearchResponse,
    DueSavedSearchesResponse,
    RecordMatchesRequest,
    RecordMatchesResponse,
    SavedSearchItem,
    SavedSearchListResponse,
)
from app.modules.saved_searches.service import SavedSearchService

router = APIRouter(prefix="/api/v1/saved-searches", tags=["saved-searches"])
internal_router = APIRouter(
    prefix="/api/v1/internal/saved-searches",
    tags=["saved-search-matcher"],
    dependencies=[Depends(require_dispatch_token)],
)
_service = SavedSearchService()


@router.get("", response_model=SavedSearchListResponse)
async def list_saved_searches(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> SavedSearchListResponse:
    """Saved searches of the tenant, with the open-match count of their last run."""
    return await _service.list_saved_searches(session, x_tenant_id)


@router.post("", response_model=SavedSearchItem)
async def create_saved_search(
    payload: CreateSavedSearchRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> SavedSearchItem:
    """Save a live-portal search under a name."""
    return await _service.create_saved_search(session, x_tenant_id, x_actor_id, idempotency_key, payload)


@router.delete("/{saved_search_id}", response_model=DeleteSavedSearchResponse)
async def delete_saved_search(
    saved_search_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> DeleteSavedSearchResponse:
    """Remove a saved search and the matches recorded for it."""
    return await _service.delete_saved_search(session, x_tenant_id, x_actor_id, saved_search_id, idempotency_key)


@internal_router.get("/due", response_model=DueSavedSearchesResponse)
async def list_due_saved_searches(
    limit: int = Query(5, ge=1, le=20),
    session: AsyncSession = Depends(get_db_session),
) -> DueSavedSearchesResponse:
    """Saved searches of all tenants, least recently run first."""
    return await _service.list_due(session, limit)


@internal_router.post("/{saved_search_id}/matches", response_model=RecordMatchesResponse)
async def record_saved_search_matches(
    saved_search_id: UUID,
    payload: RecordMatchesRequest,
    session: AsyncSession = Depends(get_db_session),
) -> RecordMatchesResponse:
    """Record the notices one scheduled run found for a saved search; only open notices count."""
    return await _service.record_matches(session, saved_search_id, payload, datetime.now(UTC))
