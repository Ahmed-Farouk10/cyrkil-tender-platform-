"""Request and response models of the bid file. Every decimal is serialised as a string."""

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Incoterm = Literal["EXW", "FOB", "CIF", "CIP", "DAP", "DDP"]
BidDecisionValue = Literal["BID", "NO_BID"]
_CURRENCY_PATTERN = r"^[A-Z]{3}$"


class BidDecisionRequest(BaseModel):
    decision: BidDecisionValue
    rationale: str = Field(min_length=1, max_length=2000)

    @field_validator("rationale")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("rationale must not be blank")
        return stripped


class BidDecisionItem(BaseModel):
    id: UUID
    decision: BidDecisionValue
    rationale: str
    decided_by: UUID
    decided_at: datetime


class ChecklistItem(BaseModel):
    key: str
    label: str
    done: bool


class ClauseCardItem(BaseModel):
    """One extracted clause on the card, with its citation and the status it was stored with."""

    clause_ref: str
    page: int
    text: str
    verification_status: str


class BidCardResponse(BaseModel):
    """Facts and checklist for the bid decision. It states no recommendation."""

    tender_id: UUID
    latest_decision: BidDecisionItem | None
    decision_required: bool
    checklist: list[ChecklistItem]
    sections_total: int
    sections_unapproved: int
    clauses_unverified: int
    quotes_recorded: int
    mandatory_conditions: list[ClauseCardItem] = Field(default_factory=list)
    evaluation_criteria: list[ClauseCardItem] = Field(default_factory=list)
    required_forms: list[ClauseCardItem] = Field(default_factory=list)
    other_requirements: list[ClauseCardItem] = Field(default_factory=list)


class CreateRfqRequest(BaseModel):
    supplier_id: UUID


class RfqItem(BaseModel):
    id: UUID
    tender_id: UUID
    supplier_id: UUID
    legal_name: str
    created_at: datetime


QuoteBasis = Literal["ESTIMATE", "CONFIRMED"]


class RecordQuoteRequest(BaseModel):
    rfq_id: UUID
    unit_price: Decimal = Field(gt=Decimal("0"), max_digits=18, decimal_places=4)
    quantity: Decimal = Field(gt=Decimal("0"), max_digits=18, decimal_places=4)
    currency: str = Field(pattern=_CURRENCY_PATTERN)
    incoterm: Incoterm
    valid_until: date
    # ESTIMATE until the supplier's written quote is checked; a CONFIRMED quote must name that quote.
    basis: QuoteBasis = "ESTIMATE"
    quote_ref: str | None = Field(default=None, max_length=120)

    @field_validator("quote_ref")
    @classmethod
    def _ref_blank_is_none(cls, value: str | None) -> str | None:
        stripped = value.strip() if value is not None else None
        return stripped or None

    @model_validator(mode="after")
    def _confirmed_needs_ref(self) -> "RecordQuoteRequest":
        if self.basis == "CONFIRMED" and self.quote_ref is None:
            raise ValueError("a CONFIRMED quote needs the quote_ref of the supplier's written quote")
        return self


class QuoteItem(BaseModel):
    id: UUID
    rfq_id: UUID
    unit_price: Decimal
    quantity: Decimal
    currency: str
    incoterm: Incoterm
    valid_until: date
    received_at: datetime
    # Defaults keep replayed responses stored before basis existed valid.
    basis: QuoteBasis = "ESTIMATE"
    quote_ref: str | None = None


class QuoteListItem(QuoteItem):
    supplier_name: str


class CompareQuotesRequest(BaseModel):
    base_currency: str = Field(pattern=_CURRENCY_PATTERN)
    # Units of base currency per one unit of each other currency, entered by the user. Never fetched.
    rates_to_base: dict[str, Decimal] = Field(default_factory=dict, max_length=20)

    @field_validator("rates_to_base")
    @classmethod
    def _valid_rates(cls, value: dict[str, Decimal]) -> dict[str, Decimal]:
        for currency, rate in value.items():
            if len(currency) != 3 or not currency.isupper() or not currency.isalpha():
                raise ValueError(f"currency code must be three upper-case letters: {currency!r}")
            if rate <= 0:
                raise ValueError(f"rate for {currency} must be positive")
        return value


class RankedQuoteItem(BaseModel):
    quote_id: UUID
    legal_name: str
    currency: str
    basis: QuoteBasis
    goods_value_base: Decimal | None
    expired: bool
    rank: int | None
    note: str


class RateUsedItem(BaseModel):
    currency: str
    # Units of the base currency per one unit of this currency. Entered by the user, never fetched.
    rate_to_base: Decimal
    source: Literal["BASE", "USER_ENTERED"]


class CompareQuotesResponse(BaseModel):
    tender_id: UUID
    base_currency: str
    rates_used: list[RateUsedItem]
    quotes: list[RankedQuoteItem]
    scope: str = Field(
        default="Goods value only: unit price times quantity at the rates you entered. Freight, duty and other "
        "landed costs are in the landed-cost calculator."
    )


class AddendumItem(BaseModel):
    """A tender version that came from an official addendum, for linking an enquiry reply to it."""

    version_id: UUID
    version_number: int
    addendum_ref: str | None
    published_at: datetime
    change_summary: list[str]


class EnquiryReplyRequest(BaseModel):
    official_reply: str = Field(min_length=1, max_length=4000)
    addendum_version_id: UUID | None = None

    @field_validator("official_reply")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("official_reply must not be blank")
        return stripped


class EnquiryItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clause_id: UUID
    status: str
    official_reply: str | None
    addendum_version_id: UUID | None
    reply_recorded_at: datetime | None


class DraftResponse(BaseModel):
    tender_id: UUID
    text: str
