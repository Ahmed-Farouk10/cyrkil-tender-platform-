"""HTTP shapes of the executive brief. Text is never sent: bullets carry a code and params, and the UI renders them."""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.modules.sector_fields.schemas import SectorFieldItem

Status = Literal["DRAFT", "APPROVED", "NEEDS_REAPPROVAL"]
Quadrant = Literal["STRENGTH", "WEAKNESS", "OPPORTUNITY", "THREAT"]
Lang = Literal["en", "fr"]


class CitationItem(BaseModel):
    kind: Literal["CLAUSE", "CERT", "AWARD", "OPTION", "QUOTE", "SIGNAL", "VERSION", "COST", "SOURCE", "DECISION", "DOCUMENT", "OUTCOME"]
    ref_id: str
    label: str
    page: int | None = None
    quote: str | None = None


class BulletItem(BaseModel):
    id: str
    quadrant: Quadrant
    code: str
    params: dict[str, Any]
    citation: CitationItem
    status: Literal["VERIFIED", "NEEDS_REVIEW"]


class HiddenItem(BaseModel):
    code: str
    ref_id: str
    reason: str
    by: UUID
    at: datetime


class AddedItem(BaseModel):
    quadrant: Quadrant
    text: str
    citation_ref: str
    by: UUID
    at: datetime


class EvidenceItem(BaseModel):
    id: str
    label: str
    expires_on: str


class ComplianceItem(BaseModel):
    clause_id: UUID
    clause_ref: str
    page: int
    requirement: str
    status: Literal["MET", "GAP", "NEEDS_EVIDENCE"]
    evidence: EvidenceItem | None
    stale: bool


class ExecDocumentItem(BaseModel):
    group: Literal["NOTICE", "CERTIFICATE"]
    id: str
    label: str
    status: Literal["VERIFIED", "NEEDS_REVIEW"]
    date: str | None


class SummaryItem(BaseModel):
    decision: Literal["BID", "NO_BID"] | None
    decision_id: UUID | None
    open_items: list[dict[str, str]]
    closing_utc: datetime | None
    buyer_timezone: str | None
    closing_time_published: bool
    version_number: int
    sanctions_status: str | None = None


class SignOffItem(BaseModel):
    approved_by_name: str | None
    approved_at: datetime | None
    document_version_id: UUID | None
    input_hash: str | None


class ConfirmedSectorCitation(SectorFieldItem):
    status: Literal["CONFIRMED"]
    document_name: str


class ExecBriefResponse(BaseModel):
    tender_id: UUID
    status: Status
    input_hash: str
    method: dict[str, int]
    summary: SummaryItem
    swot: list[BulletItem]
    hidden: list[HiddenItem]
    added: list[AddedItem]
    compliance: list[ComplianceItem]
    documents: list[ExecDocumentItem]
    sign_off: SignOffItem
    confirmed_sector_fields: list[ConfirmedSectorCitation]


class RegistryContext(BaseModel):
    """Source coverage for the tender's country, as the registry in the browser states it."""

    coverage: Literal["NATIONAL", "PARTIAL", "NONE"] | None = None
    # Names of the national sources not connected for that country.
    sources: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("sources")
    @classmethod
    def _names_short(cls, value: list[str]) -> list[str]:
        if any(not name or len(name) > 120 for name in value):
            raise ValueError("source names must be 1 to 120 characters")
        return value


class SignalCountry(BaseModel):
    signal_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$")
    country: str = Field(min_length=2, max_length=2, pattern=r"^[A-Z]{2}$")


class ExecContext(BaseModel):
    """What the browser knows that the database does not: the source registry and the countries of early signals.

    The brief uses it as an input, so it is part of the input hash. Empty when the browser sends nothing.
    """

    registry: RegistryContext = Field(default_factory=RegistryContext)
    signal_countries: list[SignalCountry] = Field(default_factory=list, max_length=200)


class HideRequest(BaseModel):
    code: str = Field(min_length=1, max_length=80)
    ref_id: str = Field(min_length=1, max_length=80)
    reason: str = Field(min_length=3, max_length=500)
    context: ExecContext = Field(default_factory=ExecContext)


class AddRequest(BaseModel):
    quadrant: Quadrant
    text: str = Field(min_length=3, max_length=300)
    citation_ref: str = Field(min_length=1, max_length=80)
    context: ExecContext = Field(default_factory=ExecContext)


class ApproveRequest(BaseModel):
    """The language of the approved PDF is the approver's current language."""

    lang: Lang = "en"
    context: ExecContext = Field(default_factory=ExecContext)


class ApproveResponse(BaseModel):
    status: Status
    approved_by_name: str
    approved_at: datetime
    document_version_id: UUID
    input_hash: str


class BriefStateResponse(BaseModel):
    status: Status
    input_hash: str
