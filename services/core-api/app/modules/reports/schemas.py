"""Input of the executive brief renderer. Strict: unknown fields are refused and every value is supplied by the caller."""

from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, Strict, field_validator

# Timestamps arrive as ISO strings in JSON; the rest of the model stays strict.
Instant = Annotated[datetime, Strict(False)]
Lang = Literal["en", "fr"]
Status = Literal["DRAFT", "APPROVED", "NEEDS_REAPPROVAL"]
Decision = Literal["BID", "NO_BID"]
GENERATED_BY = "Rules, no AI model"


def _amount(value: object) -> Decimal:
    """A finite, non-negative amount sent as a decimal string. Numbers are refused: a float would lose exactness."""
    if not isinstance(value, str):
        raise ValueError("must be a decimal string")
    try:
        amount = Decimal(value)
    except InvalidOperation as error:
        raise ValueError("must be a decimal string") from error
    if not amount.is_finite() or amount < 0:
        raise ValueError("must be a finite amount of zero or more")
    return amount


Amount = Annotated[Decimal, BeforeValidator(_amount)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Cover(_Strict):
    tender_ref: str
    title: str
    buyer: str
    country: str
    closing_utc: Instant | None
    buyer_timezone: str | None
    closing_time_published: bool
    local_timezone: str | None
    decision: Decision | None
    status: Status
    approved_by: str | None
    approved_at: Instant | None

    @field_validator("closing_utc", "approved_at")
    @classmethod
    def _has_offset(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("must include a UTC offset")
        return value

    @field_validator("buyer_timezone", "local_timezone")
    @classmethod
    def _iana_zone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as error:
            raise ValueError("must be an IANA time zone name") from error
        return value


class RefText(_Strict):
    text: str
    ref: str


class Swot(_Strict):
    strengths: list[RefText]
    weaknesses: list[RefText]
    opportunities: list[RefText]
    threats: list[RefText]


class ComplianceRow(_Strict):
    clause_ref: str
    page: Annotated[int, Field(ge=1)] | None
    requirement: str
    status: Literal["MET", "GAP", "NEEDS_EVIDENCE"]
    evidence_ref: str | None


class Bar(_Strict):
    label: str
    value: Amount


class Chart(_Strict):
    title: str
    unit: str
    currency: str | None
    bars: list[Bar] = Field(min_length=1)


class Reference(_Strict):
    ref: str
    kind: Literal["DOCUMENT", "FACT", "AWARD", "CLAUSE"]
    label: str
    page: Annotated[int, Field(ge=1)] | None
    quote: str | None
    source_url: str | None
    sha256: str | None


class BriefDocument(_Strict):
    cover: Cover
    swot: Swot
    compliance: list[ComplianceRow]
    charts: list[Chart] = Field(max_length=3)
    references: list[Reference]
    language: Lang
    generated_by: Literal["Rules, no AI model"] = GENERATED_BY
