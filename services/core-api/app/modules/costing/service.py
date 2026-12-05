"""Exact Decimal landed cost calculator with Incoterm normalization."""

from decimal import Decimal, ROUND_HALF_UP
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

_QUANT_4 = Decimal("0.0001")
_ZERO = Decimal("0.0000")

IncotermType = Literal["EXW", "FOB", "CIF", "CIP", "DAP", "DDP"]
PricingBasisType = Literal["INITIAL_ESTIMATE", "CONFIRMED_QUOTE"]

# Legs the seller pays under each Incoterm. Their cost is already inside goods_value, so the buyer's total
# must not add them again. Under DDP the duty is also inside the price. FOB has no origin leg in this model
# (shortcut: origin charges are not modelled; add an origin leg when a quote needs one).
_SELLER_PAID_LEGS: dict[str, tuple[str, ...]] = {
    "EXW": (),
    "FOB": (),
    "CIF": ("export_freight", "marine_insurance"),
    "CIP": ("export_freight", "marine_insurance"),
    "DAP": ("export_freight", "marine_insurance", "inland_transport"),
    "DDP": ("export_freight", "marine_insurance", "port_handling", "inland_transport"),
}


def _q4(value: Decimal) -> Decimal:
    """Quantize a Decimal to 4 decimal places using ROUND_HALF_UP."""
    return value.quantize(_QUANT_4, rounding=ROUND_HALF_UP)


class LandedCostCalculateRequest(BaseModel):
    """Input payload for deterministic landed cost calculation."""

    incoterm: IncotermType
    currency: str = Field(default="EUR", min_length=3, max_length=10)
    pricing_basis: PricingBasisType
    goods_value: Decimal = Field(..., ge=Decimal("0"))
    export_freight: Decimal = Field(default=_ZERO, ge=Decimal("0"))
    marine_insurance: Decimal = Field(default=_ZERO, ge=Decimal("0"))
    customs_duty_rate: Decimal = Field(default=_ZERO, ge=Decimal("0"), le=Decimal("1"))
    port_handling: Decimal = Field(default=_ZERO, ge=Decimal("0"))
    inland_transport: Decimal = Field(default=_ZERO, ge=Decimal("0"))
    bank_guarantee_fee: Decimal = Field(default=_ZERO, ge=Decimal("0"))
    duty_exempt: bool = False
    transit_days: int = Field(default=0, ge=0)


class LandedCostBreakdown(BaseModel):
    """Itemized 7-component landed cost breakdown as exact Decimal strings."""

    goods_value: str
    export_freight: str
    marine_insurance: str
    customs_duty: str
    port_handling: str
    inland_transport: str
    bank_guarantee_fee: str
    total_landed_cost: str


class LandedCostCalculateResponse(BaseModel):
    """Response envelope for landed cost calculation."""

    tender_id: UUID
    tenant_id: UUID
    incoterm: IncotermType
    currency: str
    pricing_basis: PricingBasisType
    duty_exempt: bool
    customs_duty_rate: str
    transit_days: int
    normalized_legs: list[str] = Field(default_factory=list)
    breakdown: LandedCostBreakdown


class LandedCostService:
    """Service layer performing pure Decimal landed cost calculations."""

    def calculate(
        self,
        tenant_id: UUID,
        tender_id: UUID,
        payload: LandedCostCalculateRequest,
    ) -> LandedCostCalculateResponse:
        """Normalize legs by Incoterm rules, compute duty, and sum 7 components."""
        goods_value = _q4(payload.goods_value)
        export_freight = _q4(payload.export_freight)
        marine_insurance = _q4(payload.marine_insurance)
        port_handling = _q4(payload.port_handling)
        inland_transport = _q4(payload.inland_transport)
        bank_guarantee_fee = _q4(payload.bank_guarantee_fee)

        legs = {
            "export_freight": export_freight,
            "marine_insurance": marine_insurance,
            "port_handling": port_handling,
            "inland_transport": inland_transport,
        }
        normalized_legs: list[str] = []
        for leg_name in _SELLER_PAID_LEGS[payload.incoterm]:
            if legs[leg_name] != _ZERO:
                normalized_legs.append(leg_name)
                legs[leg_name] = _ZERO
        export_freight = legs["export_freight"]
        marine_insurance = legs["marine_insurance"]
        port_handling = legs["port_handling"]
        inland_transport = legs["inland_transport"]

        # Customs value is CIF at the import border: goods plus the buyer-paid freight and insurance.
        # Under DDP the seller pays the duty, which is already inside the price, so none is added here.
        if payload.duty_exempt or payload.incoterm == "DDP":
            customs_duty = _ZERO
        else:
            customs_value = goods_value + export_freight + marine_insurance
            customs_duty = _q4(customs_value * payload.customs_duty_rate)

        total_landed_cost = _q4(
            goods_value
            + export_freight
            + marine_insurance
            + customs_duty
            + port_handling
            + inland_transport
            + bank_guarantee_fee
        )

        return LandedCostCalculateResponse(
            tender_id=tender_id,
            tenant_id=tenant_id,
            incoterm=payload.incoterm,
            currency=payload.currency.upper(),
            pricing_basis=payload.pricing_basis,
            duty_exempt=payload.duty_exempt,
            customs_duty_rate=str(_q4(payload.customs_duty_rate)),
            transit_days=payload.transit_days,
            normalized_legs=normalized_legs,
            breakdown=LandedCostBreakdown(
                goods_value=str(goods_value),
                export_freight=str(export_freight),
                marine_insurance=str(marine_insurance),
                customs_duty=str(customs_duty),
                port_handling=str(port_handling),
                inland_transport=str(inland_transport),
                bank_guarantee_fee=str(bank_guarantee_fee),
                total_landed_cost=str(total_landed_cost),
            ),
        )
