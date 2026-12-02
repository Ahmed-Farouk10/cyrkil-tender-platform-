"""Business logic and DTOs for two-stage local partner eligibility and scoring."""

from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.partners.repository import PartnerRepository

_QUANT_4 = Decimal("0.0001")
_ZERO = Decimal("0.0000")
_GOVERNANCE_NOTICE = "Proposal does not alone establish tender eligibility — requires human verification"

DEFAULT_WEIGHT_SECTOR_EXECUTION = Decimal("0.35")
DEFAULT_WEIGHT_DELIVERY_RELIABILITY = Decimal("0.25")
DEFAULT_WEIGHT_FINANCIAL_CAPACITY = Decimal("0.20")
DEFAULT_WEIGHT_COMPLIANCE_MATURITY = Decimal("0.20")


def _quantize_4(value: Decimal) -> Decimal:
    """Quantize a Decimal to 4 decimal places using ROUND_HALF_UP."""
    return value.quantize(_QUANT_4, rounding=ROUND_HALF_UP)


class PartnerScoreWeights(BaseModel):
    """Exact Decimal weights for Stage 2 partner scoring."""

    sector_execution: Decimal = Field(default=DEFAULT_WEIGHT_SECTOR_EXECUTION, ge=Decimal("0"), le=Decimal("1"))
    delivery_reliability: Decimal = Field(default=DEFAULT_WEIGHT_DELIVERY_RELIABILITY, ge=Decimal("0"), le=Decimal("1"))
    financial_capacity: Decimal = Field(default=DEFAULT_WEIGHT_FINANCIAL_CAPACITY, ge=Decimal("0"), le=Decimal("1"))
    compliance_maturity: Decimal = Field(default=DEFAULT_WEIGHT_COMPLIANCE_MATURITY, ge=Decimal("0"), le=Decimal("1"))

    @model_validator(mode="after")
    def validate_sum(self) -> "PartnerScoreWeights":
        total = (
            self.sector_execution
            + self.delivery_reliability
            + self.financial_capacity
            + self.compliance_maturity
        )
        if total != Decimal("1.00") and total != Decimal("1"):
            raise ValueError(f"Scoring weights must sum to 1.00, got {total}.")
        return self


class PartnerDimensionInput(BaseModel):
    """Optional per-partner dimension scores (0-100) for Stage 2 weighted scoring."""

    partner_id: UUID
    sector_execution: Decimal = Field(..., ge=Decimal("0"), le=Decimal("100"))
    delivery_reliability: Decimal = Field(..., ge=Decimal("0"), le=Decimal("100"))
    financial_capacity: Decimal = Field(..., ge=Decimal("0"), le=Decimal("100"))
    compliance_maturity: Decimal = Field(..., ge=Decimal("0"), le=Decimal("100"))


class PartnerScoreRequest(BaseModel):
    """Optional request payload for POST /partners/score."""

    weights: PartnerScoreWeights = Field(default_factory=PartnerScoreWeights)
    partner_inputs: list[PartnerDimensionInput] = Field(default_factory=list)


class PartnerDimensionBreakdown(BaseModel):
    """Exact Decimal dimension scores used in Stage 2 calculation."""

    sector_execution: str
    delivery_reliability: str
    financial_capacity: str
    compliance_maturity: str


class PartnerScoreItem(BaseModel):
    """Ranked partner evaluation result."""

    rank: int
    partner_id: UUID
    legal_name: str
    country: str
    lei_or_reg_number: str | None = None
    active_registration: bool
    sanctions_screening_status: str
    has_required_license: bool
    tax_clearance_expires_at: date
    eligible: bool
    disqualification_reasons: list[str] = Field(default_factory=list)
    weighted_score: str | None = None
    dimension_scores: PartnerDimensionBreakdown | None = None
    covers: list[str] = Field(default_factory=list)
    missing_gaps: list[str] = Field(default_factory=list)


class PartnerScoreResponse(BaseModel):
    """Response envelope for two-stage local partner scoring."""

    tender_id: UUID
    tender_version_id: UUID
    validity_end_date: date
    weights: dict[str, str]
    total_partners: int
    eligible_count: int
    governance_notice: str = _GOVERNANCE_NOTICE
    items: list[PartnerScoreItem] = Field(default_factory=list)


class PartnerService:
    """Service layer implementing Stage 1 hard eligibility filter and Stage 2 Decimal scoring."""

    def __init__(self, repository: PartnerRepository | None = None) -> None:
        self._repository = repository or PartnerRepository()

    async def score_partners(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        request: PartnerScoreRequest | None = None,
    ) -> PartnerScoreResponse:
        """Run deterministic Stage 1 eligibility and Stage 2 weighted scoring."""
        data = await self._repository.get_partner_scoring_data(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
        )
        if data is None:
            raise HTTPException(status_code=404, detail="Tender not found.")

        active_version = data["active_version"]
        if active_version is None:
            raise HTTPException(status_code=404, detail="Active tender version not found.")

        if active_version.closing_at_utc is not None:
            validity_end_date = active_version.closing_at_utc.date() + timedelta(
                days=active_version.bid_validity_days
            )
        else:
            validity_end_date = date.today() + timedelta(days=active_version.bid_validity_days)

        effective_request = request or PartnerScoreRequest()
        weights = effective_request.weights
        inputs_by_partner = {inp.partner_id: inp for inp in effective_request.partner_inputs}
        evaluations_by_partner = data["evaluations_by_partner"]

        scored_items: list[tuple[bool, Decimal, str, PartnerScoreItem]] = []

        for partner in data["partners"]:
            disqualification_reasons: list[str] = []

            if not partner.active_registration:
                disqualification_reasons.append("Registration is inactive.")
            if partner.sanctions_screening_status != "CLEAR":
                disqualification_reasons.append(
                    f"Sanctions screening status is {partner.sanctions_screening_status} (must be CLEAR)."
                )
            if not partner.has_required_license:
                disqualification_reasons.append("Missing required local license.")
            if partner.tax_clearance_expires_at < validity_end_date:
                disqualification_reasons.append(
                    f"Tax clearance expires {partner.tax_clearance_expires_at.isoformat()} "
                    f"before bid validity end {validity_end_date.isoformat()}."
                )

            eligible = len(disqualification_reasons) == 0
            stored_eval = evaluations_by_partner.get(partner.id)
            covers = [str(c) for c in (stored_eval.covers_json or [])] if stored_eval else []
            missing_gaps = [str(g) for g in (stored_eval.missing_gaps_json or [])] if stored_eval else []

            weighted_score_str: str | None = None
            dimension_breakdown: PartnerDimensionBreakdown | None = None
            sort_score = Decimal("-1")

            if eligible:
                dim_input = inputs_by_partner.get(partner.id)
                if dim_input is not None:
                    sec_exec = dim_input.sector_execution
                    deliv_rel = dim_input.delivery_reliability
                    fin_cap = dim_input.financial_capacity
                    comp_mat = dim_input.compliance_maturity
                elif stored_eval is not None and stored_eval.weighted_score is not None:
                    base_score = _quantize_4(stored_eval.weighted_score)
                    sec_exec = base_score
                    deliv_rel = base_score
                    fin_cap = base_score
                    comp_mat = base_score
                else:
                    sec_exec = _ZERO
                    deliv_rel = _ZERO
                    fin_cap = _ZERO
                    comp_mat = _ZERO

                raw_weighted = (
                    weights.sector_execution * sec_exec
                    + weights.delivery_reliability * deliv_rel
                    + weights.financial_capacity * fin_cap
                    + weights.compliance_maturity * comp_mat
                )
                quantized_score = _quantize_4(raw_weighted)
                weighted_score_str = str(quantized_score)
                sort_score = quantized_score
                dimension_breakdown = PartnerDimensionBreakdown(
                    sector_execution=str(_quantize_4(sec_exec)),
                    delivery_reliability=str(_quantize_4(deliv_rel)),
                    financial_capacity=str(_quantize_4(fin_cap)),
                    compliance_maturity=str(_quantize_4(comp_mat)),
                )

            item = PartnerScoreItem(
                rank=0,
                partner_id=partner.id,
                legal_name=partner.legal_name,
                country=partner.country,
                lei_or_reg_number=partner.lei_or_reg_number,
                active_registration=partner.active_registration,
                sanctions_screening_status=partner.sanctions_screening_status,
                has_required_license=partner.has_required_license,
                tax_clearance_expires_at=partner.tax_clearance_expires_at,
                eligible=eligible,
                disqualification_reasons=disqualification_reasons,
                weighted_score=weighted_score_str,
                dimension_scores=dimension_breakdown,
                covers=covers,
                missing_gaps=missing_gaps,
            )
            scored_items.append((eligible, sort_score, partner.legal_name, item))

        # Eligible descending by weighted_score, then ineligible last (alphabetical tie-break)
        scored_items.sort(key=lambda row: (not row[0], -row[1], row[2]))

        ranked_items: list[PartnerScoreItem] = []
        eligible_count = 0
        for idx, (eligible, _score, _name, item) in enumerate(scored_items, start=1):
            if eligible:
                eligible_count += 1
            ranked_items.append(item.model_copy(update={"rank": idx}))

        return PartnerScoreResponse(
            tender_id=tender_id,
            tender_version_id=active_version.id,
            validity_end_date=validity_end_date,
            weights={
                "sector_execution": str(weights.sector_execution),
                "delivery_reliability": str(weights.delivery_reliability),
                "financial_capacity": str(weights.financial_capacity),
                "compliance_maturity": str(weights.compliance_maturity),
            },
            total_partners=len(ranked_items),
            eligible_count=eligible_count,
            governance_notice=_GOVERNANCE_NOTICE,
            items=ranked_items,
        )
