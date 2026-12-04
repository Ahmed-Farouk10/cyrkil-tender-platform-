"""HTTP routes of signal review. No logic here: delegates to SignalReviewService."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.signals.schemas import SignalReviewItem, SignalReviewRequest, SignalReviewsResponse
from app.modules.signals.service import SignalReviewService

router = APIRouter(prefix="/api/v1/signals", tags=["signals"])
_service = SignalReviewService()


@router.get("/reviews", response_model=SignalReviewsResponse)
async def list_signal_reviews(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> SignalReviewsResponse:
    """Every early-signal decision of this tenant, newest first, with the reviewer and the date."""
    return await _service.list_reviews(session, x_tenant_id)


@router.post("/reviews", response_model=SignalReviewItem)
async def record_signal_review(
    payload: SignalReviewRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> SignalReviewItem:
    """Confirm or dismiss one early signal. A dismissal needs a note; a repeat with the same key replays the result."""
    return await _service.record_review(session, x_tenant_id, x_actor_id, idempotency_key, payload)
