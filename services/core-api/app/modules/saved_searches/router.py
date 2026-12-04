"""HTTP routes of saved searches. No logic here: each handler delegates to SavedSearchService."""

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.alerts.router import require_dispatch_token
from app.modules.saved_searches.schemas import (
    CreateRoutingRuleRequest,
    CreateSavedSearchRequest,
    DeleteRoutingRuleResponse,
    DeleteSavedSearchResponse,
    DueSavedSearchesResponse,
    RecordMatchesRequest,
    RecordMatchesResponse,
    RoutingRuleItem,
    RoutingRuleListResponse,
    SavedSearchItem,
    SavedSearchListResponse,
    UpdateRoutingRuleRequest,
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


@router.get("/routing-rules", response_model=RoutingRuleListResponse)
async def list_routing_rules(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> RoutingRuleListResponse:
    """Routing rules of the tenant, with whether each webhook is connected and its last routed result."""
    return await _service.list_routing_rules(session, x_tenant_id)


@router.post("/{saved_search_id}/routing-rules", response_model=RoutingRuleItem)
async def create_routing_rule(
    saved_search_id: UUID,
    payload: CreateRoutingRuleRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> RoutingRuleItem:
    """Send this saved search's new matches to a Slack or Teams webhook named by an env key."""
    return await _service.create_routing_rule(session, x_tenant_id, x_actor_id, idempotency_key, saved_search_id, payload)


@router.patch("/routing-rules/{rule_id}", response_model=RoutingRuleItem)
async def update_routing_rule(
    rule_id: UUID,
    payload: UpdateRoutingRuleRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> RoutingRuleItem:
    """Rename a routing rule or switch it on and off."""
    return await _service.update_routing_rule(session, x_tenant_id, x_actor_id, idempotency_key, rule_id, payload)


@router.delete("/routing-rules/{rule_id}", response_model=DeleteRoutingRuleResponse)
async def delete_routing_rule(
    rule_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> DeleteRoutingRuleResponse:
    """Remove a routing rule; events already waiting for it are then marked failed."""
    return await _service.delete_routing_rule(session, x_tenant_id, x_actor_id, idempotency_key, rule_id)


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
