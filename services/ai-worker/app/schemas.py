"""Strict Pydantic v2 schemas for the CYRKIL AI Worker."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

AI_DISCLOSURE_TEXT: Literal["AI SYSTEM — NOT A HUMAN"] = "AI SYSTEM — NOT A HUMAN"
SupportedLang = Literal["EN", "FR", "AR"]


def _require_non_blank(value: str) -> str:
    if not value.strip():
        raise ValueError("Value must not be blank")
    return value


class ExtractedClause(BaseModel):
    """A single extracted tender clause with mandatory verbatim citation."""

    document_version_id: UUID
    page_number: int = Field(ge=1)
    clause_ref: str = Field(min_length=1)
    category: str = Field(min_length=1)
    requirement_text: str = Field(min_length=1)
    verbatim_quote: str = Field(min_length=1)
    confidence: float = Field(ge=0.0, le=1.0)
    verification_status: Literal["VERIFIED", "NEEDS_REVIEW"]
    guardrail_reason: str | None = None
    ai_disclosure: Literal["AI SYSTEM — NOT A HUMAN"] = AI_DISCLOSURE_TEXT

    @field_validator("clause_ref", "verbatim_quote")
    @classmethod
    def _validate_non_blank(cls, value: str) -> str:
        return _require_non_blank(value)


class ExtractClausesRequest(BaseModel):
    """Request payload for clause extraction with source page grounding."""

    document_version_id: UUID
    source_pages: dict[int, str] = Field(min_length=1)

    @field_validator("source_pages")
    @classmethod
    def _validate_source_pages(cls, value: dict[int, str]) -> dict[int, str]:
        for page_num, text in value.items():
            if page_num < 1:
                raise ValueError(f"page_number must be >= 1, got {page_num}")
            if not text.strip():
                raise ValueError(f"source_pages[{page_num}] must not be blank")
        return value


class ExtractClausesResponse(BaseModel):
    """Response payload containing extracted and guardrail-verified clauses."""

    document_version_id: UUID
    clauses: list[ExtractedClause]
    provider: str
    ai_disclosure: Literal["AI SYSTEM — NOT A HUMAN"] = AI_DISCLOSURE_TEXT


class HsMatchRequest(BaseModel):
    """Request payload for HS/CPV code matching grounded in a cited clause."""

    document_version_id: UUID
    page_number: int = Field(ge=1)
    clause_ref: str = Field(min_length=1)
    verbatim_quote: str = Field(min_length=1)
    source_text: str | None = None
    # Specifications and certificates the item requires, and what is known about the candidate product.
    requirements: list[str] = Field(default_factory=list, max_length=200)
    candidate_product: str | None = None

    @field_validator("clause_ref", "verbatim_quote")
    @classmethod
    def _validate_non_blank(cls, value: str) -> str:
        return _require_non_blank(value)


class HsMatchResponse(BaseModel):
    """Response payload for HS/CPV classification with guardrail status."""

    provider: str = ""

    document_version_id: UUID
    page_number: int = Field(ge=1)
    clause_ref: str = Field(min_length=1)
    verbatim_quote: str = Field(min_length=1)
    proposed_hs_code: str | None = Field(default=None, min_length=1)
    proposed_cpv_code: str | None = Field(default=None, min_length=1)
    rationale: str = Field(min_length=1)
    # Phrases of the cited text that drove the match, and requirements the candidate does not evidence.
    matched_because: list[str] = Field(default_factory=list)
    missing_for_compliance: list[str] = Field(default_factory=list)
    confidence: float = Field(ge=0.0, le=1.0)
    verification_status: Literal["VERIFIED", "NEEDS_REVIEW"]
    guardrail_reason: str | None = None
    ai_disclosure: Literal["AI SYSTEM — NOT A HUMAN"] = AI_DISCLOSURE_TEXT


class ItemCitation(BaseModel):
    """Where in the document a value is written, word for word."""

    document_version_id: UUID
    page: int = Field(ge=1)
    clause_ref: str = Field(min_length=1, max_length=64)
    verbatim_quote: str = Field(min_length=1, max_length=2000)


class CitedField(BaseModel):
    """One extracted value; without a verbatim quote it is always NEEDS_REVIEW."""

    value: str = Field(min_length=1, max_length=4000)
    citation: ItemCitation | None = None
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    verification_status: Literal["VERIFIED", "NEEDS_REVIEW"] = "NEEDS_REVIEW"
    guardrail_reason: str | None = None


class ExtractedItem(BaseModel):
    description: CitedField
    quantity: CitedField | None = None
    unit: CitedField | None = None
    specifications: list[CitedField] = Field(default_factory=list)
    certificates: list[CitedField] = Field(default_factory=list)


class ExtractItemsRequest(ExtractClausesRequest):
    """Same grounding input as clause extraction: the document version and its pages."""


class ExtractItemsResponse(BaseModel):
    document_version_id: UUID
    items: list[ExtractedItem]
    provider: str
    ai_disclosure: Literal["AI SYSTEM — NOT A HUMAN"] = AI_DISCLOSURE_TEXT


class TranslateRequest(BaseModel):
    """Request payload for EN/FR/AR tender text translation."""

    text: str = Field(min_length=1)
    source_lang: SupportedLang
    target_lang: SupportedLang
    clause_refs: list[str] = Field(default_factory=list)
    document_version_id: UUID | None = None

    @field_validator("text")
    @classmethod
    def _validate_text(cls, value: str) -> str:
        return _require_non_blank(value)


class TranslateResponse(BaseModel):
    """Response payload for tender translation preserving clause references."""

    provider: str = ""

    source_lang: SupportedLang
    target_lang: SupportedLang
    translated_text: str = Field(min_length=1)
    preserved_clause_refs: list[str]
    translation_status: Literal["TRANSLATED", "NOT_TRANSLATED_OFFLINE_FIXTURE"] = "TRANSLATED"
    ai_disclosure: Literal["AI SYSTEM — NOT A HUMAN"] = AI_DISCLOSURE_TEXT


class GroundedNoticeInput(BaseModel):
    """Live official tender notice passed into grounded Q&A synthesis."""

    external_ref: str = Field(min_length=1)
    portal: str = Field(min_length=1)
    title: str = Field(min_length=1)
    buyer_name: str = Field(min_length=1)
    country: str = Field(min_length=1)
    published_on: str | None = None
    deadline: str | None = None
    official_url: str = Field(min_length=1)


class GroundedAskRequest(BaseModel):
    """Request payload for zero-hallucination procurement Q&A."""

    question: str = Field(..., min_length=2)
    notices: list[GroundedNoticeInput] = Field(default_factory=list)
    response_lang: SupportedLang = "EN"


class GroundedAskResponse(BaseModel):
    """Response payload guaranteed to cite only supplied live notices."""

    question: str
    answer: str
    grounding_status: Literal[
        "VERIFIED_ZERO_HALLUCINATION",
        "DETERMINISTIC_FALLBACK",
        "NO_MATCHING_NOTICES",
    ]
    cited_refs: list[str]
    rejected_ungrounded_refs: list[str] = Field(default_factory=list)
    provider: str
    ai_disclosure: Literal["AI SYSTEM — NOT A HUMAN"] = AI_DISCLOSURE_TEXT


EMBEDDING_DIMENSIONS = 1024
MAX_EMBED_TEXT_CHARS = 8000
RERANK_MAX_PASSAGES = 20


class UsageOut(BaseModel):
    """Tokens behind one response, summed over its model calls. `measured` is False when estimated (chars / 4)."""

    model: str
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    calls: int = Field(ge=0)
    measured: bool


class EmbedRequest(BaseModel):
    """Texts to embed. A chunk or a question; one vector per text, in order."""

    texts: list[str] = Field(min_length=1, max_length=64)

    @field_validator("texts")
    @classmethod
    def _validate_texts(cls, value: list[str]) -> list[str]:
        for text in value:
            _require_non_blank(text)
            if len(text) > MAX_EMBED_TEXT_CHARS:
                raise ValueError(f"Each text must be at most {MAX_EMBED_TEXT_CHARS} characters")
        return value


class EmbedResponse(BaseModel):
    vectors: list[list[float]]
    dimensions: int = EMBEDDING_DIMENSIONS
    provider: str = ""
    usage: UsageOut | None = None

    @field_validator("vectors")
    @classmethod
    def _validate_dimensions(cls, value: list[list[float]]) -> list[list[float]]:
        if any(len(vector) != EMBEDDING_DIMENSIONS for vector in value):
            raise ValueError(f"Every vector must have {EMBEDDING_DIMENSIONS} dimensions")
        return value


class PassageInput(BaseModel):
    """One retrieved passage of a tender document. The model may cite only these."""

    chunk_id: UUID
    page: int = Field(ge=1)
    clause_ref: str | None = None
    text: str = Field(min_length=1, max_length=4000)


class AnswerPassagesRequest(BaseModel):
    """A question and the passages retrieved for it. Nothing else is given to the model."""

    question: str = Field(min_length=2, max_length=500)
    passages: list[PassageInput] = Field(min_length=1, max_length=12)
    response_lang: SupportedLang = "EN"


class PassageCitation(BaseModel):
    chunk_id: UUID
    quote: str = Field(min_length=1, max_length=2000)


class PassageClaim(BaseModel):
    """One verbatim quote, with an optional short label naming what it answers. Verified by core-api, not here."""

    label: str | None = Field(default=None, max_length=200)
    citations: list[PassageCitation] = Field(default_factory=list, max_length=8)


class AnswerPassagesResponse(BaseModel):
    claims: list[PassageClaim] = Field(default_factory=list, max_length=20)
    unanswered: list[str] = Field(default_factory=list, max_length=20)
    provider: str = ""
    ai_disclosure: Literal["AI SYSTEM — NOT A HUMAN"] = AI_DISCLOSURE_TEXT
    usage: UsageOut | None = None


class RerankRequest(BaseModel):
    """A question and candidate passages. The reranker only orders them; it never writes text."""

    question: str = Field(min_length=2, max_length=500)
    passages: list[str] = Field(min_length=1, max_length=RERANK_MAX_PASSAGES)

    @field_validator("passages")
    @classmethod
    def _validate_passages(cls, value: list[str]) -> list[str]:
        for text in value:
            _require_non_blank(text)
            if len(text) > MAX_EMBED_TEXT_CHARS:
                raise ValueError(f"Each passage must be at most {MAX_EMBED_TEXT_CHARS} characters")
        return value


class RerankResponse(BaseModel):
    """One relevance score per passage, in request order. Higher is more relevant."""

    scores: list[float]
    provider: str = ""
    usage: UsageOut | None = None


class RewriteQueryRequest(BaseModel):
    question: str = Field(min_length=2, max_length=500)


class RewriteQueryResponse(BaseModel):
    """Search keywords only. Used to retrieve passages again; never shown and never an answer."""

    keywords: str = Field(max_length=200)
    provider: str = ""
    usage: UsageOut | None = None


BID_INPUT_CAP = 25


class BidInputItem(BaseModel):
    """One proposed bid input, with the quotes it rests on. Verified by core-api, never trusted here."""

    text: str = Field(min_length=1, max_length=1000)
    citations: list[PassageCitation] = Field(default_factory=list, max_length=8)


class BidInputDeadline(BidInputItem):
    """A deadline as written: its kind, and date_text copied verbatim from a quote. Never parsed into a date."""

    kind: Literal["CLOSING", "ENQUIRY", "SITE_VISIT", "OTHER"]
    date_text: str = Field(min_length=1, max_length=200)


class BidInputsRequest(BaseModel):
    """The passages retrieved for a tender version. Nothing else is given to the model."""

    passages: list[PassageInput] = Field(min_length=1, max_length=24)


class BidInputsResponse(BaseModel):
    mandatory_conditions: list[BidInputItem] = Field(default_factory=list, max_length=BID_INPUT_CAP)
    evaluation_criteria: list[BidInputItem] = Field(default_factory=list, max_length=BID_INPUT_CAP)
    required_forms: list[BidInputItem] = Field(default_factory=list, max_length=BID_INPUT_CAP)
    deadlines: list[BidInputDeadline] = Field(default_factory=list, max_length=BID_INPUT_CAP)
    provider: str = ""
    ai_disclosure: Literal["AI SYSTEM — NOT A HUMAN"] = AI_DISCLOSURE_TEXT
