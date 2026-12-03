"""FastAPI router for tender listing, search, and live portal import endpoints."""

from uuid import UUID

from fastapi import APIRouter, Body, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.alerts.router import require_dispatch_token
from app.modules.tenders.product_service import ProductSearchResponse, ProductService
from app.modules.tenders.repository import TenderFilters
from app.modules.tenders.refresh_service import (
    DueRefreshResponse,
    ObservedRequest,
    ObservedResponse,
    RefreshService,
)
from app.modules.tenders.service import (
    ArchiveTenderRequest,
    ImportLiveTenderRequest,
    ImportLiveTenderResponse,
    ReminderLeadDaysRequest,
    RemindersResponse,
    TenderArchiveResponse,
    TenderClausesResponse,
    TenderDetailResponse,
    TenderListResponse,
    TenderSearchResponse,
    TenderService,
    build_filters,
)

router = APIRouter(prefix="/api/v1/tenders", tags=["tenders"])
_service = TenderService()
_refresh_service = RefreshService()
_product_service = ProductService()


def tender_filters(
    sector: str | None = Query(None, max_length=64, description="Sector id (see sectors.py)"),
    country: str | None = Query(None, max_length=700, description="ISO2 code, or several separated by commas"),
    buyer: str | None = Query(None, max_length=120, description="Part of the buyer name"),
    open_only: bool = Query(False, description="Only open notices whose deadline is still ahead"),
) -> TenderFilters:
    return build_filters(sector, country, buyer, open_only)
internal_router = APIRouter(
    prefix="/api/v1/internal/tenders",
    tags=["tender-refresh"],
    dependencies=[Depends(require_dispatch_token)],
)


@internal_router.get("/due-refresh", response_model=DueRefreshResponse)
async def list_tenders_due_for_refresh(
    limit: int = Query(20, ge=1, le=50),
    session: AsyncSession = Depends(get_db_session),
) -> DueRefreshResponse:
    """Open imported tenders of all tenants, least recently checked first."""
    return await _refresh_service.list_due(session, limit)


@internal_router.post("/{tender_id}/observed", response_model=ObservedResponse)
async def record_observed_notice(
    tender_id: UUID,
    payload: ObservedRequest,
    session: AsyncSession = Depends(get_db_session),
) -> ObservedResponse:
    """Apply the newest official notice facts to one tender, under that tenant's RLS context."""
    return await _refresh_service.record_observation(session, tender_id, payload)


@router.get("", response_model=TenderListResponse)
async def list_tenders(
    limit: int = Query(50, ge=1, le=100),
    archived: bool = Query(False, description="List only the tenders removed from the list"),
    filters: TenderFilters = Depends(tender_filters),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> TenderListResponse:
    """List the tenders in the workspace for the authenticated tenant."""
    return await _service.list_tenders(
        session=session,
        tenant_id=x_tenant_id,
        limit=limit,
        archived=archived,
        filters=filters,
    )


@router.post("/import", response_model=ImportLiveTenderResponse)
async def import_live_tender(
    payload: ImportLiveTenderRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> ImportLiveTenderResponse:
    """Import a live official portal notice into the tenant workspace."""
    return await _service.import_live_tender_idempotent(
        session=session,
        tenant_id=x_tenant_id,
        actor_id=x_actor_id,
        idempotency_key=idempotency_key,
        payload=payload,
    )


@router.get("/search", response_model=TenderSearchResponse)
async def search_tenders(
    q: str = Query(..., min_length=1, description="Full-text search query"),
    limit: int = Query(20, ge=1, le=100),
    filters: TenderFilters = Depends(tender_filters),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> TenderSearchResponse:
    """Search tenders and clauses for the authenticated tenant."""
    return await _service.search_tenders(
        session=session,
        tenant_id=x_tenant_id,
        query=q,
        limit=limit,
        filters=filters,
    )


@router.get("/product-search", response_model=ProductSearchResponse)
async def search_by_product(
    q: str = Query(..., min_length=2, max_length=80, description="Product name or HS code"),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> ProductSearchResponse:
    """Imported tenders asking for a product and suppliers recorded against it."""
    return await _product_service.search(session=session, tenant_id=x_tenant_id, query=q)


@router.get("/{tender_id}", response_model=TenderDetailResponse)
async def get_tender(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> TenderDetailResponse:
    """One tender with its notice status, linked award and official links."""
    return await _service.get_tender(session=session, tenant_id=x_tenant_id, tender_id=tender_id)


@router.get("/{tender_id}/clauses", response_model=TenderClausesResponse)
async def list_tender_clauses(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> TenderClausesResponse:
    """List active-version clauses for the given tender."""
    return await _service.list_clauses(
        session=session,
        tenant_id=x_tenant_id,
        tender_id=tender_id,
    )


@router.post("/{tender_id}/archive", response_model=TenderArchiveResponse)
async def archive_tender(
    tender_id: UUID,
    payload: ArchiveTenderRequest = Body(default_factory=ArchiveTenderRequest),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> TenderArchiveResponse:
    """Remove a tender from the list. Its history and approvals are kept."""
    return await _service.set_archived(
        session, x_tenant_id, x_actor_id, tender_id, idempotency_key, archive=True, reason=payload.reason
    )


@router.post("/{tender_id}/restore", response_model=TenderArchiveResponse)
async def restore_tender(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> TenderArchiveResponse:
    """Put a removed tender back on the list."""
    return await _service.set_archived(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, archive=False)


@router.get("/{tender_id}/reminders", response_model=RemindersResponse)
async def get_tender_reminders(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> RemindersResponse:
    """Reminder lead days and the pending reminders of the current version."""
    return await _service.get_reminders(session, x_tenant_id, tender_id)


@router.put("/{tender_id}/reminders", response_model=RemindersResponse)
async def set_tender_reminders(
    tender_id: UUID,
    payload: ReminderLeadDaysRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> RemindersResponse:
    """Replace the reminder lead days; pending reminders are re-queued for the current version."""
    return await _service.set_reminders(
        session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload.lead_days
    )
