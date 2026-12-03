"""HTTP route for private tenders. No logic here: delegates to PrivateRequestsService."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.private_requests.schemas import CreatePrivateTenderRequest, PrivateTenderItem
from app.modules.private_requests.service import PrivateRequestsService

router = APIRouter(tags=["private-requests"])
_service = PrivateRequestsService()


@router.post("/api/v1/private-tenders", response_model=PrivateTenderItem)
async def create_private_tender(
    payload: CreatePrivateTenderRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> PrivateTenderItem:
    """Enter a tender by hand. It appears in the workspace with source PRIVATE and no official link."""
    return await _service.create(session, x_tenant_id, x_actor_id, idempotency_key, payload)
