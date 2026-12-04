"""HTTP routes of the bid file. No logic here: delegates to BidFileService."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.bid_file.schemas import (
    AddendumItem,
    BidCardResponse,
    BidDecisionItem,
    BidDecisionRequest,
    BidPackageResponse,
    CompareQuotesRequest,
    CompareQuotesResponse,
    CreateRfqRequest,
    DeletedItem,
    DraftResponse,
    EnquiryItem,
    EnquiryReplyRequest,
    GuaranteeItem,
    GuaranteeRequest,
    PackageFileItem,
    PackageFileRequest,
    PackageRulesItem,
    PackageRulesRequest,
    QuoteItem,
    QuoteListItem,
    RecordQuoteRequest,
    RfqItem,
)
from app.modules.bid_file.service import BidFileService

router = APIRouter(tags=["bid-file"])
_service = BidFileService()


@router.get("/api/v1/tenders/{tender_id}/bid-card", response_model=BidCardResponse)
async def get_bid_card(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> BidCardResponse:
    """Facts, checklist and the latest recorded decision. States no recommendation."""
    return await _service.card(session, x_tenant_id, tender_id)


@router.post("/api/v1/tenders/{tender_id}/bid-decision", response_model=BidDecisionItem)
async def record_bid_decision(
    tender_id: UUID,
    payload: BidDecisionRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> BidDecisionItem:
    """Record a bid or no-bid decision. Only the authorised signatory may record one."""
    return await _service.record_decision(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.get("/api/v1/tenders/{tender_id}/rfqs", response_model=list[RfqItem])
async def list_rfqs(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> list[RfqItem]:
    return await _service.list_rfqs(session, x_tenant_id, tender_id)


@router.post("/api/v1/tenders/{tender_id}/rfqs", response_model=RfqItem)
async def create_rfq(
    tender_id: UUID,
    payload: CreateRfqRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> RfqItem:
    """Prepare a request for quotation to one supplier. Records it; nothing is sent."""
    return await _service.create_rfq(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.get("/api/v1/tenders/{tender_id}/quotes", response_model=list[QuoteListItem])
async def list_quotes(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> list[QuoteListItem]:
    """Every quote recorded on the tender, newest first, with its basis (estimate or confirmed)."""
    return await _service.list_quotes(session, x_tenant_id, tender_id)


@router.post("/api/v1/tenders/{tender_id}/quotes", response_model=QuoteItem)
async def record_quote(
    tender_id: UUID,
    payload: RecordQuoteRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> QuoteItem:
    return await _service.record_quote(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.post("/api/v1/tenders/{tender_id}/quotes/compare", response_model=CompareQuotesResponse)
async def compare_quotes(
    tender_id: UUID,
    payload: CompareQuotesRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> CompareQuotesResponse:
    """Rank quotes by goods value at the rates you entered. Read-only."""
    return await _service.compare_quotes(session, x_tenant_id, tender_id, payload)


@router.post("/api/v1/tenders/{tender_id}/enquiries/{enquiry_id}/reply", response_model=EnquiryItem)
async def reply_to_enquiry(
    tender_id: UUID,
    enquiry_id: UUID,
    payload: EnquiryReplyRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> EnquiryItem:
    """Record the buyer's reply, linked to its addendum version. Queues a re-alert for the tender."""
    return await _service.reply_to_enquiry(
        session, x_tenant_id, x_actor_id, tender_id, enquiry_id, idempotency_key, payload
    )


@router.get("/api/v1/tenders/{tender_id}/addenda", response_model=list[AddendumItem])
async def list_addenda(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> list[AddendumItem]:
    """Addendum versions of the tender, oldest first. An enquiry reply can be linked to one of them."""
    return await _service.list_addenda(session, x_tenant_id, tender_id)


@router.get("/api/v1/tenders/{tender_id}/bid-draft", response_model=DraftResponse)
async def get_bid_draft(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> DraftResponse:
    """One draft per envelope from the current clauses, each with its verbatim source quote. No generated wording."""
    return await _service.draft(session, x_tenant_id, tender_id)


@router.get("/api/v1/tenders/{tender_id}/bid-package", response_model=BidPackageResponse)
async def get_bid_package(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> BidPackageResponse:
    """Guarantees, submission package files and package rules, as a person recorded them."""
    return await _service.package(session, x_tenant_id, tender_id)


@router.post("/api/v1/tenders/{tender_id}/bid-guarantees", response_model=GuaranteeItem)
async def create_guarantee(
    tender_id: UUID,
    payload: GuaranteeRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> GuaranteeItem:
    return await _service.create_guarantee(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.put("/api/v1/tenders/{tender_id}/bid-guarantees/{guarantee_id}", response_model=GuaranteeItem)
async def update_guarantee(
    tender_id: UUID,
    guarantee_id: UUID,
    payload: GuaranteeRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> GuaranteeItem:
    return await _service.update_guarantee(session, x_tenant_id, x_actor_id, tender_id, guarantee_id, idempotency_key, payload)


@router.delete("/api/v1/tenders/{tender_id}/bid-guarantees/{guarantee_id}", response_model=DeletedItem)
async def delete_guarantee(
    tender_id: UUID,
    guarantee_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> DeletedItem:
    return await _service.delete_guarantee(session, x_tenant_id, x_actor_id, tender_id, guarantee_id, idempotency_key)


@router.post("/api/v1/tenders/{tender_id}/bid-package-files", response_model=PackageFileItem)
async def create_package_file(
    tender_id: UUID,
    payload: PackageFileRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> PackageFileItem:
    return await _service.create_package_file(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.put("/api/v1/tenders/{tender_id}/bid-package-files/{file_id}", response_model=PackageFileItem)
async def update_package_file(
    tender_id: UUID,
    file_id: UUID,
    payload: PackageFileRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> PackageFileItem:
    return await _service.update_package_file(session, x_tenant_id, x_actor_id, tender_id, file_id, idempotency_key, payload)


@router.delete("/api/v1/tenders/{tender_id}/bid-package-files/{file_id}", response_model=DeletedItem)
async def delete_package_file(
    tender_id: UUID,
    file_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> DeletedItem:
    return await _service.delete_package_file(session, x_tenant_id, x_actor_id, tender_id, file_id, idempotency_key)


@router.put("/api/v1/tenders/{tender_id}/bid-package-rules", response_model=PackageRulesItem)
async def put_package_rules(
    tender_id: UUID,
    payload: PackageRulesRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> PackageRulesItem:
    """Allowed formats, required file order and the clause they come from. A person enters them."""
    return await _service.put_package_rules(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)
