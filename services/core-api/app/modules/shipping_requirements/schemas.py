"""Request and response models for supply options, origin eligibility and the requirements checklist.

Every cost line, rule and status is user-entered. Each cost line carries its source (ENTERED, or QUOTE for a confirmed
quote) so the screen can say so; duty is never estimated.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

Basis = Literal["ESTIMATE", "CONFIRMED"]
CostKind = Literal["FREIGHT", "INSURANCE", "DUTY", "HANDLING", "INLAND", "BANK_FEE", "OTHER"]
OriginStatusValue = Literal["ELIGIBLE", "NOT_ELIGIBLE", "NOT_PUBLISHED"]
RouteMode = Literal["SEA", "AIR", "ROAD", "RAIL"]
CustomsTreatment = Literal["EXEMPT", "PREFERENTIAL", "STANDARD", "UNKNOWN"]
RequirementStatus = Literal["MET", "OPEN", "NOT_APPLICABLE"]
_ISO2 = r"^[A-Z]{2}$"
_ISO3 = r"^[A-Z]{3}$"
DUTY_SCOPE = "Duty is entered by you from the official tariff. The platform does not estimate it."


class CostLineInput(BaseModel):
    kind: CostKind
    amount: Decimal = Field(ge=Decimal("0"), max_digits=18, decimal_places=4)
    note: str | None = Field(default=None, max_length=300)


class CreateSupplyOptionRequest(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    origin_country: str = Field(pattern=_ISO2)
    currency: str = Field(pattern=_ISO3)
    basis: Basis
    ship_on: date | None = None
    transit_days: int | None = Field(default=None, ge=0, le=365)
    arrival_on: date | None = None
    cost_lines: list[CostLineInput] = Field(default_factory=list, max_length=20)
    # The supplier's written quote this option rests on. Required when basis is CONFIRMED.
    quote_ref: str | None = Field(default=None, max_length=120)

    @field_validator("label")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("label must not be blank")
        return stripped

    @field_validator("quote_ref")
    @classmethod
    def _ref_blank_is_none(cls, value: str | None) -> str | None:
        stripped = value.strip() if value is not None else None
        return stripped or None

    @model_validator(mode="after")
    def _confirmed_needs_ref(self) -> "CreateSupplyOptionRequest":
        if self.basis == "CONFIRMED" and self.quote_ref is None:
            raise ValueError("a CONFIRMED option needs the quote_ref of the supplier's written quote")
        return self


class CostLineItem(BaseModel):
    kind: CostKind
    amount: str
    note: str | None
    # ENTERED by a person, or QUOTE when the option rests on a confirmed supplier quote.
    source: Literal["ENTERED", "QUOTE", "TARIFF_SOURCE"] = "ENTERED"


class RouteLegInput(BaseModel):
    from_point: str = Field(min_length=1, max_length=120)
    to_point: str = Field(min_length=1, max_length=120)
    mode: RouteMode
    transit_days: int = Field(ge=0, le=365)
    clearance_days: int | None = Field(default=None, ge=0, le=365)
    storage_days: int | None = Field(default=None, ge=0, le=365)
    distance_km: Decimal | None = Field(default=None, ge=Decimal("0"), max_digits=18, decimal_places=4)
    note: str | None = Field(default=None, max_length=300)

    @field_validator("from_point", "to_point")
    @classmethod
    def _point_not_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("a leg point must not be blank")
        return stripped

    @field_validator("note")
    @classmethod
    def _note_blank_is_none(cls, value: str | None) -> str | None:
        stripped = value.strip() if value is not None else None
        return stripped or None


class UpdateRouteRequest(BaseModel):
    """The whole route of one option, replaced at once, with how its customs treatment was read."""

    customs_treatment: CustomsTreatment
    treatment_source: str | None = Field(default=None, max_length=300)
    legs: list[RouteLegInput] = Field(default_factory=list, max_length=20)

    @field_validator("treatment_source")
    @classmethod
    def _source_blank_is_none(cls, value: str | None) -> str | None:
        stripped = value.strip() if value is not None else None
        return stripped or None

    @model_validator(mode="after")
    def _treatment_needs_source(self) -> "UpdateRouteRequest":
        if self.customs_treatment != "UNKNOWN" and self.treatment_source is None:
            raise ValueError("a customs treatment needs the source it was read from")
        return self


class RouteLegItem(BaseModel):
    seq: int
    from_point: str
    to_point: str
    mode: RouteMode
    transit_days: int
    clearance_days: int | None
    storage_days: int | None
    distance_km: str | None
    note: str | None


class SupplyOptionItem(BaseModel):
    id: UUID
    label: str
    origin_country: str
    currency: str
    basis: Basis
    quote_ref: str | None = None
    ship_on: date | None
    transit_days: int | None
    arrival_on: date | None
    cost_lines: list[CostLineItem]
    created_at: datetime
    customs_treatment: CustomsTreatment = "UNKNOWN"
    treatment_source: str | None = None
    route_legs: list[RouteLegItem] = Field(default_factory=list)


class ReasonItem(BaseModel):
    """A structured reason: a stable code the screen words in EN or FR, with the values it needs. Never a sentence."""

    code: str
    params: dict[str, Any]


class RankedSupplyOptionItem(BaseModel):
    option: SupplyOptionItem
    # Null when the lines cannot be summed in one currency; landed_total_reason then gives the code and values.
    landed_total: str | None
    landed_total_currency: str | None
    landed_total_reason: ReasonItem | None
    origin_status: OriginStatusValue
    arrival_on: date | None
    arrives_before_required: bool | None
    rank: int | None
    door_to_door_days: int | None = None
    exit_point: str | None = None
    entry_point: str | None = None
    customs_treatment: CustomsTreatment = "UNKNOWN"
    total_distance_km: str | None = None
    # Why this option ranks ahead of the next one in its currency: codes, not sentences.
    reasons: list[ReasonItem] = Field(default_factory=list)


class SupplyOptionsResponse(BaseModel):
    tender_id: UUID
    required_by: date | None
    options: list[RankedSupplyOptionItem]
    duty_scope: str = DUTY_SCOPE


class OriginEligibilityRequest(BaseModel):
    eligible: bool
    source_note: str = Field(min_length=1, max_length=500)

    @field_validator("source_note")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("source_note must not be blank")
        return stripped


class OriginEligibilityItem(BaseModel):
    country: str
    eligible: bool
    source_note: str
    recorded_at: datetime


class CreateRequirementRequest(BaseModel):
    label: str = Field(min_length=1, max_length=200)
    official_url: str | None = Field(default=None, max_length=500, pattern=r"^https://\S+$")


class CheckRequirementRequest(BaseModel):
    status: RequirementStatus
    official_url: str | None = Field(default=None, max_length=500, pattern=r"^https://\S+$")
    last_checked_on: date


class RequirementItem(BaseModel):
    id: UUID
    label: str
    status: RequirementStatus
    official_url: str | None
    last_checked_on: date | None
    needs_review: bool


class RequirementsResponse(BaseModel):
    tender_id: UUID
    items: list[RequirementItem]
