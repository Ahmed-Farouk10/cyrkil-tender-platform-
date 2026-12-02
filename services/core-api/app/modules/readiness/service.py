"""Business logic and DTOs for bid readiness aggregation and enquiry drafting."""

from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import BidEnquiry
from app.modules.readiness.repository import ReadinessRepository

_AI_DISCLOSURE = "AI SYSTEM — NOT A HUMAN"


class DeadlineSummaryDTO(BaseModel):
    """Buyer and user-local deadline representation with unpublished-time warnings."""

    closing_at_utc: datetime | None = None
    buyer_timezone: str | None = None
    closing_at_buyer_tz: str | None = None
    user_timezone: str
    closing_at_user_tz: str | None = None
    closing_time_published: bool
    timezone_published: bool
    deadline_status: str
    warnings: list[str] = Field(default_factory=list)


class SupplierReadinessSummaryDTO(BaseModel):
    """Compliant vs non-compliant supplier evaluation counts."""

    total_evaluations: int
    compliant_count: int
    non_compliant_count: int


class PartnerReadinessSummaryDTO(BaseModel):
    """Eligible vs ineligible local partner counts."""

    total_evaluated: int
    eligible_count: int


class BidSectionStatusDTO(BaseModel):
    """Status and missing items for a bid section."""

    id: UUID
    section_key: str
    status: str
    approved_tender_version_id: UUID | None = None
    assigned_reviewer_id: UUID | None = None
    missing_items: list[str] = Field(default_factory=list)


class SanctionsGateSummaryDTO(BaseModel):
    """Aggregated sanctions gate across evaluated suppliers and local partners."""

    status: Literal["CLEAR", "NEEDS_REVIEW", "BLOCKED"]
    clear_count: int
    needs_review_count: int
    flagged_count: int
    blocked_count: int


class BidReadinessResponse(BaseModel):
    """Bid / No-Bid Readiness Card response."""

    tender_id: UUID
    external_ref: str
    title: str
    is_simulated_seed: bool
    seed_badge: str | None = None
    current_version_number: int
    status: str
    deadline_summary: DeadlineSummaryDTO
    supplier_summary: SupplierReadinessSummaryDTO
    partner_summary: PartnerReadinessSummaryDTO
    bid_sections: list[BidSectionStatusDTO] = Field(default_factory=list)
    missing_documents: list[str] = Field(default_factory=list)
    sanctions_gate_summary: SanctionsGateSummaryDTO
    recommendation: Literal["GO", "CONDITIONAL_GO", "BLOCKED"]


class CreateEnquiryRequest(BaseModel):
    """Request payload for drafting a buyer clarification enquiry."""

    clause_id: UUID
    draft_question: str = Field(..., min_length=1)


class CreateEnquiryResponse(BaseModel):
    """Response payload for a drafted buyer enquiry (never auto-submitted)."""

    id: UUID
    tender_id: UUID
    clause_id: UUID
    draft_question: str
    status: str
    requires_human_approval: bool
    auto_submitted: bool
    ai_disclosure: str


class EnquiryItem(BaseModel):
    """Saved buyer clarification enquiry draft."""

    id: UUID
    tender_id: UUID
    clause_id: UUID
    clause_ref: str | None = None
    draft_question: str
    status: str
    official_reply: str | None = None
    requires_human_approval: bool
    auto_submitted: bool
    ai_disclosure: str


class EnquiryListResponse(BaseModel):
    """Response envelope for listing saved buyer enquiry drafts."""

    tender_id: UUID
    total: int
    items: list[EnquiryItem]


def _convert_tz_iso(dt_utc: datetime | None, tz_name: str | None) -> str | None:
    """Convert a UTC datetime to an ISO-8601 string in the target IANA timezone."""
    if dt_utc is None or not tz_name:
        return None
    aware_utc = dt_utc if dt_utc.tzinfo is not None else dt_utc.replace(tzinfo=UTC)
    try:
        return aware_utc.astimezone(ZoneInfo(tz_name)).isoformat()
    except ZoneInfoNotFoundError:
        return None


class ReadinessService:
    """Service layer for Bid / No-Bid readiness aggregation and idempotent enquiry drafting."""

    def __init__(
        self,
        repository: ReadinessRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
    ) -> None:
        self._repository = repository or ReadinessRepository()
        self._idempotency = idempotency_service or IdempotencyService()

    async def get_bid_readiness(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        user_timezone: str | None = None,
    ) -> BidReadinessResponse:
        """Aggregate the deterministic Bid / No-Bid Readiness Card for a tender."""
        data = await self._repository.get_bid_readiness_data(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
        )
        if data is None:
            raise HTTPException(status_code=404, detail="Tender not found.")

        active_version = data["active_version"]
        if active_version is None:
            raise HTTPException(status_code=404, detail="Active tender version not found.")

        tenant = data["tenant"]
        effective_user_tz = user_timezone or (tenant.default_timezone if tenant else "UTC")
        try:
            ZoneInfo(effective_user_tz)
        except ZoneInfoNotFoundError as exc:
            raise HTTPException(
                status_code=422,
                detail=f"Invalid user_timezone '{effective_user_tz}'.",
            ) from exc

        tender = data["tender"]
        deadline_warnings: list[str] = []
        if (
            not active_version.closing_time_published
            or not active_version.timezone_published
            or active_version.closing_at_utc is None
        ):
            deadline_warnings.append("UNPUBLISHED_TIME")

        deadline_summary = DeadlineSummaryDTO(
            closing_at_utc=active_version.closing_at_utc,
            buyer_timezone=active_version.buyer_timezone,
            closing_at_buyer_tz=_convert_tz_iso(
                active_version.closing_at_utc,
                active_version.buyer_timezone,
            ),
            user_timezone=effective_user_tz,
            closing_at_user_tz=_convert_tz_iso(
                active_version.closing_at_utc,
                effective_user_tz,
            ),
            closing_time_published=active_version.closing_time_published,
            timezone_published=active_version.timezone_published,
            deadline_status=active_version.deadline_status,
            warnings=deadline_warnings,
        )

        supplier_evals = data["supplier_evals"]
        compliant_count = sum(1 for ev in supplier_evals if ev.compliance_status == "COMPLIANT")
        non_compliant_count = len(supplier_evals) - compliant_count

        partner_evals = data["partner_evals"]
        eligible_partner_count = sum(1 for ev in partner_evals if ev.eligible)

        bid_sections_out: list[BidSectionStatusDTO] = []
        missing_documents: list[str] = []
        for sec in sorted(data["bid_sections"], key=lambda s: s.section_key):
            missing_items = [str(item) for item in (sec.missing_items_json or [])]
            missing_documents.extend(missing_items)
            bid_sections_out.append(
                BidSectionStatusDTO(
                    id=sec.id,
                    section_key=sec.section_key,
                    status=sec.status,
                    approved_tender_version_id=sec.approved_tender_version_id,
                    assigned_reviewer_id=sec.assigned_reviewer_id,
                    missing_items=missing_items,
                )
            )
        missing_documents = list(dict.fromkeys(missing_documents))

        sanctions_statuses = [
            s.sanctions_screening_status for s in data["suppliers"]
        ] + [
            p.sanctions_screening_status for p in data["partners"]
        ]
        clear_count = sum(1 for st in sanctions_statuses if st == "CLEAR")
        needs_review_count = sum(1 for st in sanctions_statuses if st == "NEEDS_REVIEW")
        flagged_count = sum(1 for st in sanctions_statuses if st == "FLAGGED")
        blocked_count = sum(1 for st in sanctions_statuses if st == "BLOCKED")

        if blocked_count > 0 or flagged_count > 0:
            sanctions_gate_status: Literal["CLEAR", "NEEDS_REVIEW", "BLOCKED"] = "BLOCKED"
        elif needs_review_count > 0:
            sanctions_gate_status = "NEEDS_REVIEW"
        else:
            sanctions_gate_status = "CLEAR"

        sanctions_gate_summary = SanctionsGateSummaryDTO(
            status=sanctions_gate_status,
            clear_count=clear_count,
            needs_review_count=needs_review_count,
            flagged_count=flagged_count,
            blocked_count=blocked_count,
        )

        is_deadline_expired = active_version.deadline_status == "EXPIRED" or (
            active_version.closing_at_utc is not None
            and active_version.closing_at_utc < datetime.now(UTC)
        )

        all_sections_approved = bool(bid_sections_out) and all(
            sec.status == "APPROVED" for sec in bid_sections_out
        )

        if (
            sanctions_gate_status == "BLOCKED"
            or is_deadline_expired
            or (len(supplier_evals) > 0 and compliant_count == 0)
        ):
            recommendation: Literal["GO", "CONDITIONAL_GO", "BLOCKED"] = "BLOCKED"
        elif (
            compliant_count == 0
            or sanctions_gate_status == "NEEDS_REVIEW"
            or len(deadline_warnings) > 0
            or len(missing_documents) > 0
            or not all_sections_approved
            or (tender.is_simulated_seed and eligible_partner_count == 0)
        ):
            recommendation = "CONDITIONAL_GO"
        else:
            recommendation = "GO"

        return BidReadinessResponse(
            tender_id=tender.id,
            external_ref=tender.external_ref,
            title=tender.title,
            is_simulated_seed=tender.is_simulated_seed,
            seed_badge=tender.seed_badge,
            current_version_number=active_version.version_number,
            status=tender.status,
            deadline_summary=deadline_summary,
            supplier_summary=SupplierReadinessSummaryDTO(
                total_evaluations=len(supplier_evals),
                compliant_count=compliant_count,
                non_compliant_count=non_compliant_count,
            ),
            partner_summary=PartnerReadinessSummaryDTO(
                total_evaluated=len(partner_evals),
                eligible_count=eligible_partner_count,
            ),
            bid_sections=bid_sections_out,
            missing_documents=missing_documents,
            sanctions_gate_summary=sanctions_gate_summary,
            recommendation=recommendation,
        )

    async def create_enquiry(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: CreateEnquiryRequest,
    ) -> tuple[int, dict[str, Any]]:
        """Create a draft buyer enquiry with idempotency enforcement and explicit commit."""
        clean_question = payload.draft_question.strip()
        if not clean_question:
            raise HTTPException(
                status_code=422,
                detail="draft_question must not be empty.",
            )

        endpoint_key = f"POST:/api/v1/tenders/{tender_id}/enquiries"
        request_hash = self._idempotency.compute_request_hash(
            {
                "tender_id": str(tender_id),
                "clause_id": str(payload.clause_id),
                "draft_question": clean_question,
            }
        )

        # Ensure RLS tenant context is bound before checking idempotency_keys
        tender, clause = await self._repository.get_tender_and_clause(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            clause_id=payload.clause_id,
        )

        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint_key,
            request_hash=request_hash,
        )
        if cached is not None:
            return cached["status_code"], cached["body"]

        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        if clause is None:
            raise HTTPException(status_code=404, detail="Tender clause not found.")

        enquiry = BidEnquiry(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_id=tender_id,
            clause_id=payload.clause_id,
            draft_question=clean_question,
            status="DRAFT",
        )
        await self._repository.create_bid_enquiry(session=session, enquiry=enquiry)

        response_body: dict[str, Any] = {
            "id": str(enquiry.id),
            "tender_id": str(enquiry.tender_id),
            "clause_id": str(enquiry.clause_id),
            "draft_question": enquiry.draft_question,
            "status": "DRAFT",
            "requires_human_approval": True,
            "auto_submitted": False,
            "ai_disclosure": _AI_DISCLOSURE,
        }

        saved = await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint_key,
            request_hash=request_hash,
            response_status=201,
            response_body_json=response_body,
        )
        await session.commit()
        return saved["status_code"], saved["body"]

    async def list_enquiries(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> EnquiryListResponse:
        """List saved buyer clarification enquiry drafts for a tender."""
        rows = await self._repository.list_bid_enquiries(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
        )
        if rows is None:
            raise HTTPException(status_code=404, detail="Tender not found.")

        items = [
            EnquiryItem(
                id=enquiry.id,
                tender_id=enquiry.tender_id,
                clause_id=enquiry.clause_id,
                clause_ref=clause_ref,
                draft_question=enquiry.draft_question,
                status=enquiry.status,
                official_reply=enquiry.official_reply,
                requires_human_approval=True,
                auto_submitted=False,
                ai_disclosure=_AI_DISCLOSURE,
            )
            for enquiry, clause_ref in rows
        ]
        return EnquiryListResponse(tender_id=tender_id, total=len(items), items=items)
