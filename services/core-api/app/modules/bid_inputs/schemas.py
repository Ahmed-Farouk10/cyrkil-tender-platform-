"""Shapes of bid-input extraction. Every item is AI output: it stays NEEDS_REVIEW until a person confirms it."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.modules.document_qa.schemas import AI_DISCLOSURE, CitationOut, ModelCitation, SourceOut

DEADLINE_KINDS = Literal["CLOSING", "ENQUIRY", "SITE_VISIT", "OTHER"]
LIST_NAMES = ("mandatory_conditions", "evaluation_criteria", "required_forms", "deadlines")


class ModelItem(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    citations: list[ModelCitation] = Field(default_factory=list, max_length=8)


class ModelDeadline(ModelItem):
    kind: DEADLINE_KINDS
    # The date as the document writes it. Never parsed: it must appear verbatim in one of its quotes.
    date_text: str = Field(min_length=1, max_length=200)


class ModelInputs(BaseModel):
    """The ai-worker's answer, parsed strictly. A malformed answer is refused, not repaired."""

    mandatory_conditions: list[ModelItem] = Field(default_factory=list, max_length=25)
    evaluation_criteria: list[ModelItem] = Field(default_factory=list, max_length=25)
    required_forms: list[ModelItem] = Field(default_factory=list, max_length=25)
    deadlines: list[ModelDeadline] = Field(default_factory=list, max_length=25)
    provider: str = ""


class InputItemOut(BaseModel):
    item_key: str
    text: str
    citations: list[CitationOut]
    kind: DEADLINE_KINDS | None = None
    date_text: str | None = None
    verification_status: Literal["NEEDS_REVIEW", "CONFIRMED"]
    confirmed_by: UUID | None = None


class BidInputsOut(BaseModel):
    extraction_id: UUID
    tender_version_id: UUID
    # The provider that wrote the items; the human reading them sees which model proposed them.
    provider: str
    created_at: datetime
    created_by: UUID
    kept_count: int
    dropped_count: int
    mandatory_conditions: list[InputItemOut]
    evaluation_criteria: list[InputItemOut]
    required_forms: list[InputItemOut]
    deadlines: list[InputItemOut]
    # Every passage the model was given. Citation chips open these.
    sources: list[SourceOut]
    ai_disclosure: Literal["AI SYSTEM — NOT A HUMAN"] = AI_DISCLOSURE


class ConfirmInputItemResponse(BaseModel):
    extraction_id: UUID
    item_key: str
    verification_status: Literal["CONFIRMED"] = "CONFIRMED"
    confirmed_by: UUID
