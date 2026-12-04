"""Request and response models of the bid file. Every decimal is serialised as a string."""

import re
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
    # The supplier chosen with a BID. Only a BID names one.
    supplier_id: UUID | None = None

    @field_validator("rationale")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("rationale must not be blank")
        return stripped

    @model_validator(mode="after")
    def _supplier_only_with_bid(self) -> "BidDecisionRequest":
        if self.decision == "NO_BID" and self.supplier_id is not None:
            raise ValueError("a NO_BID decision does not name a supplier")
        return self


class BidDecisionItem(BaseModel):
    id: UUID
    decision: BidDecisionValue
    rationale: str
    decided_by: UUID
    decided_at: datetime
    supplier_id: UUID | None = None


class ChecklistReasonItem(BaseModel):
    code: str
    params: dict[str, str] = {}


class ChecklistItem(BaseModel):
    key: str
    label_key: str
    done: bool
    reasons: list[ChecklistReasonItem] = []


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
    # True when the reply changes the condition the enquiry asked about; sections on the tender then need re-approval.
    changes_condition: bool = False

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


class EnvelopeDraftItem(BaseModel):
    envelope: str
    label: str
    text: str


class DraftResponse(BaseModel):
    tender_id: UUID
    drafts: list[EnvelopeDraftItem]


GuaranteeKind = Literal["BID_BOND", "PERFORMANCE", "ADVANCE_PAYMENT", "OTHER"]
GuaranteeStatus = Literal["REQUIRED", "REQUESTED", "RECEIVED"]
Envelope = Literal["TECHNICAL", "FINANCIAL", "ADMINISTRATIVE", "BUYER_FORMS"]
_FORMAT_PATTERN = re.compile(r"^[a-z0-9]{1,10}$")


def _format_or_none(value: str) -> str:
    """A file extension in lower case without its dot. Raises when it is not a plain extension."""
    cleaned = value.strip().lstrip(".").lower()
    if not _FORMAT_PATTERN.match(cleaned):
        raise ValueError(f"file format must be a plain extension such as pdf or xlsx: {value!r}")
    return cleaned


class GuaranteeRequest(BaseModel):
    kind: GuaranteeKind
    # Entered from the guarantee itself. Null while the amount is not known.
    amount: Decimal | None = None
    currency: str | None = None
    issuer: str | None = Field(default=None, max_length=200)
    expires_on: date | None = None
    status: GuaranteeStatus = "REQUIRED"
    clause_id: UUID | None = None

    @field_validator("amount")
    @classmethod
    def _positive_amount(cls, value: Decimal | None) -> Decimal | None:
        if value is not None and (value <= 0 or value.as_tuple().exponent < -4):
            raise ValueError("amount must be positive with at most four decimal places")
        return value

    @field_validator("currency")
    @classmethod
    def _currency_code(cls, value: str | None) -> str | None:
        if value is not None and not re.fullmatch(r"[A-Z]{3}", value):
            raise ValueError("currency must be three upper-case letters")
        return value

    @field_validator("issuer")
    @classmethod
    def _issuer_blank_is_none(cls, value: str | None) -> str | None:
        return (value.strip() or None) if value is not None else None

    @model_validator(mode="after")
    def _amount_needs_currency(self) -> "GuaranteeRequest":
        if self.amount is not None and self.currency is None:
            raise ValueError("an amount needs its currency")
        return self


class GuaranteeItem(BaseModel):
    id: UUID
    kind: GuaranteeKind
    amount: Decimal | None
    currency: str | None
    issuer: str | None
    expires_on: date | None
    status: GuaranteeStatus
    clause_id: UUID | None
    recorded_by: UUID
    recorded_at: datetime


class PackageFileRequest(BaseModel):
    envelope: Envelope
    position: int = Field(ge=1, le=10000)
    file_name: str = Field(min_length=1, max_length=300)
    file_format: str = Field(min_length=1, max_length=20)
    needs_signature: bool = False
    # Entered by the person who signed. Both stay null until a person records the signature.
    signed_by: str | None = Field(default=None, max_length=200)
    signed_on: date | None = None

    @field_validator("file_name")
    @classmethod
    def _name_not_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("file_name must not be blank")
        return stripped

    @field_validator("file_format")
    @classmethod
    def _format(cls, value: str) -> str:
        return _format_or_none(value)

    @field_validator("signed_by")
    @classmethod
    def _signed_by_blank_is_none(cls, value: str | None) -> str | None:
        return (value.strip() or None) if value is not None else None


class PackageFileItem(BaseModel):
    id: UUID
    envelope: Envelope
    position: int
    file_name: str
    file_format: str
    needs_signature: bool
    signed_by: str | None
    signed_on: date | None
    recorded_by: UUID
    recorded_at: datetime


class PackageRulesRequest(BaseModel):
    # Lower-case extensions the buyer accepts. Null or empty: not recorded.
    allowed_formats: list[str] | None = None
    # File names in the order the buyer wants them within each envelope. Null or empty: not recorded.
    required_order: list[str] | None = None
    source_clause_id: UUID | None = None

    @field_validator("allowed_formats")
    @classmethod
    def _formats(cls, value: list[str] | None) -> list[str] | None:
        if not value:
            return None
        return sorted({_format_or_none(item) for item in value})

    @field_validator("required_order")
    @classmethod
    def _order(cls, value: list[str] | None) -> list[str] | None:
        if not value:
            return None
        names = [item.strip() for item in value]
        if any(not name for name in names) or len(set(names)) != len(names):
            raise ValueError("required_order must name each file once, with no blank names")
        return names


class PackageRulesItem(BaseModel):
    allowed_formats: list[str] | None
    required_order: list[str] | None
    source_clause_id: UUID | None
    entered_by: UUID


class BidPackageResponse(BaseModel):
    tender_id: UUID
    guarantees: list[GuaranteeItem]
    package_files: list[PackageFileItem]
    rules: PackageRulesItem | None


class DeletedItem(BaseModel):
    id: UUID
    deleted: bool = True
