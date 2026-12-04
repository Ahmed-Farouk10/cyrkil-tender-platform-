"""Request and response shapes of the company dossier, GLEIF import and bid outcomes."""

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

OrganisationKind = Literal["OWN", "SUPPLIER", "PARTNER", "BUYER", "COMPETITOR"]
FactKind = Literal[
    "LEGAL_NAME", "LEI", "REGISTRY_NUMBER", "COUNTRY", "ADDRESS", "ENTITY_STATUS", "REGISTRATION_STATUS",
    "RENEWAL_DATE", "CERTIFICATE", "PAST_AWARD", "CAPACITY", "DOCUMENT", "OTHER",
]
EnteredSource = Literal["ENTERED", "UPLOAD"]
Outcome = Literal["WON", "LOST", "NO_AWARD"]


class CreateOrganisationRequest(BaseModel):
    kind: OrganisationKind
    display_name: str | None = Field(default=None, max_length=200)
    country: str | None = Field(default=None, pattern=r"^[A-Z]{2}$")
    lei: str | None = Field(default=None, pattern=r"^[A-Z0-9]{20}$")
    supplier_id: UUID | None = None
    partner_id: UUID | None = None
    buyer_id: UUID | None = None


class OrganisationListItem(BaseModel):
    id: UUID
    kind: str
    # Read through the link for a supplier, partner or buyer; None when nothing is recorded.
    name: str | None
    country: str | None
    lei: str | None
    linked: bool


class OrganisationListResponse(BaseModel):
    items: list[OrganisationListItem]


class DocumentRef(BaseModel):
    id: UUID
    document_name: str
    version_number: int
    sha256: str
    tender_id: UUID
    tender_title: str | None


class FactItem(BaseModel):
    id: UUID
    kind: str
    value: str
    source: str
    source_ref: str | None
    source_url: str | None
    checked_on: date
    status: str
    recorded_by_name: str | None
    recorded_at: datetime
    confirmed_by_name: str | None
    confirmed_at: datetime | None
    document: DocumentRef | None


class DerivedFactItem(BaseModel):
    """A fact CYRKIL works out from its own records on every read. Nothing here is stored."""

    kind: str
    value: str | None
    source: Literal["CYRKIL"] = "CYRKIL"
    source_ref: str | None
    source_url: str | None = None
    checked_on: date | None
    status: str
    # EXACT or POSSIBLE for a name match; None when the fact is not a name match.
    match: str | None
    # Data only (titles, amounts, dates, codes), never sentences. The UI labels the keys.
    details: dict[str, str | None] = Field(default_factory=dict)


class OrganisationDossier(BaseModel):
    id: UUID
    kind: str
    name: str | None
    country: str | None
    lei: str | None
    linked: bool
    facts: list[FactItem]
    derived: list[DerivedFactItem]


class AddFactRequest(BaseModel):
    kind: FactKind
    value: str = Field(min_length=1, max_length=1000)
    source: EnteredSource
    document_version_id: UUID | None = None
    source_url: str | None = Field(default=None, max_length=500)
    checked_on: date | None = None

    @model_validator(mode="after")
    def _source_matches_evidence(self) -> "AddFactRequest":
        if self.source == "UPLOAD" and self.document_version_id is None:
            raise ValueError("an uploaded fact must name its document version")
        if self.source == "ENTERED" and self.document_version_id is not None:
            raise ValueError("an entered fact cannot name a document version")
        if self.source_url is not None and not self.source_url.startswith("https://"):
            raise ValueError("the source must be an https address")
        return self


class GleifSearchItem(BaseModel):
    lei: str
    name: str


class GleifSearchResponse(BaseModel):
    items: list[GleifSearchItem]


class GleifImportRequest(BaseModel):
    lei: str = Field(pattern=r"^[A-Z0-9]{20}$")
    kind: OrganisationKind
    organisation_id: UUID | None = None


class EvidenceDocumentItem(BaseModel):
    """A recorded version of a tender document a fact can cite."""

    id: UUID
    document_name: str
    version_number: int
    sha256: str
    tender_id: UUID
    tender_title: str | None
    is_current: bool
    recorded_at: datetime


class EvidenceDocumentListResponse(BaseModel):
    items: list[EvidenceDocumentItem]


class BidOutcomeSuggestion(BaseModel):
    outcome: Outcome
    match_kind: str | None
    matched_name: str | None


class BidOutcomeConfirmed(BaseModel):
    outcome: Outcome
    suggested: bool
    confirmed_by_name: str | None
    confirmed_at: datetime | None


class BidOutcomeItem(BaseModel):
    tender_id: UUID
    title: str
    buyer_name: str
    buyer_country: str
    cpv_code: str
    award_record_id: UUID
    winner_name: str | None
    awarded_on: date | None
    suggestion: BidOutcomeSuggestion | None
    confirmed: BidOutcomeConfirmed | None


class WinRateItem(BaseModel):
    key: str
    wins: int
    confirmed: int
    rate: Decimal | None
    enough: bool


class BidOutcomesResponse(BaseModel):
    items: list[BidOutcomeItem]
    own_company: bool
    win_rates: dict[str, list[WinRateItem]]


class ConfirmOutcomeRequest(BaseModel):
    outcome: Outcome
