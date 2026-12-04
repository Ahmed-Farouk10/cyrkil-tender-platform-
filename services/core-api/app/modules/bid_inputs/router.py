"""HTTP routes of bid inputs. No logic here: delegates to BidInputsService."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.bid_inputs.schemas import BidInputsOut, ConfirmInputItemResponse
from app.modules.bid_inputs.service import BidInputsService

router = APIRouter(tags=["bid-inputs"])
_service = BidInputsService()


@router.post("/api/v1/tenders/{tender_id}/bid-inputs/extract", response_model=BidInputsOut)
async def extract_bid_inputs(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> BidInputsOut:
    """Propose mandatory conditions, criteria, forms and deadlines from the tender's documents. Every item needs a person's confirmation."""
    return await _service.extract(session, x_tenant_id, x_actor_id, tender_id, idempotency_key)


@router.get("/api/v1/tenders/{tender_id}/bid-inputs", response_model=BidInputsOut | None)
async def latest_bid_inputs(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> BidInputsOut | None:
    """The latest extraction of this tender, or null when none has been made."""
    return await _service.latest(session, x_tenant_id, x_actor_id, tender_id)


@router.post(
    "/api/v1/tenders/{tender_id}/bid-inputs/{extraction_id}/items/{item_key}/confirm",
    response_model=ConfirmInputItemResponse,
)
async def confirm_bid_input_item(
    tender_id: UUID,
    extraction_id: UUID,
    item_key: str,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> ConfirmInputItemResponse:
    """A person confirms one proposed item. Recorded in the audit log."""
    return await _service.confirm(
        session, x_tenant_id, x_actor_id, tender_id, extraction_id, item_key, idempotency_key
    )
