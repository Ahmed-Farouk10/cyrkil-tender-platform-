"""Request and response shapes of document Q&A. Every answer is AI output: each claim carries the quotes it was verified by."""

from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

# bge-m3: multilingual, so French tender text is embedded in the same space as English questions.
EMBEDDING_DIMENSIONS = 1024
AI_DISCLOSURE: Literal["AI SYSTEM — NOT A HUMAN"] = "AI SYSTEM — NOT A HUMAN"


class IndexDocumentResponse(BaseModel):
    document_id: UUID
    tender_version_id: UUID
    chunks: int
    embedded_chunks: int
    embedding_status: Literal["EMBEDDED", "NOT_EMBEDDED"]
    # Set when the embedding service did not answer: the chunks are still searched by their words.
    embedding_error: str | None = None


class AskRequest(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    # Null asks the current version; an explicit id asks that version of this tender.
    tender_version_id: UUID | None = None


class CitationOut(BaseModel):
    chunk_id: UUID
    quote: str


class ClaimOut(BaseModel):
    text: str
    citations: list[CitationOut]


class SourceOut(BaseModel):
    """A passage that was retrieved for the question. Citations can only point at these."""

    chunk_id: UUID
    document_id: UUID
    document_name: str
    page: int
    clause_ref: str | None
    text: str


class AskResponse(BaseModel):
    answer_id: UUID
    # PAUSED: the daily AI budget is spent and the fallback failed too. The passages are still listed.
    status: Literal["ANSWERED", "PARTIAL", "ABSTAINED", "PAUSED"]
    answer: str
    claims: list[ClaimOut]
    unanswered: list[str]
    sources: list[SourceOut]
    searched: str
    tender_version_id: UUID
    verified_count: int
    dropped_count: int
    # The provider that wrote the claims; null when no model was asked (nothing relevant was retrieved).
    answered_by: str | None
    embedding_status: Literal["EMBEDDED", "FTS_ONLY"]
    ai_disclosure: Literal["AI SYSTEM — NOT A HUMAN"] = AI_DISCLOSURE
    # True when the first pass abstained and the question was rewritten once for a second pass.
    retried: bool = False
    # True when the answer was served from the cache: it cost no neurons and is audited as a cache hit.
    cache_hit: bool = False
    neurons: int = 0


class AiUsageOut(BaseModel):
    """Today's Workers AI spend (UTC day). Account totals and this tenant's share; no other tenant's figures."""

    day: date
    neurons_used: int
    calls: int
    ceiling: int
    percent_used: float
    tenant_neurons_used: int
    tenant_share: int
    # PRIMARY, CHEAPEST (90% of the ceiling) or FALLBACK_ONLY (at the ceiling, or the tenant's share is used).
    route: Literal["PRIMARY", "CHEAPEST", "FALLBACK_ONLY"]
    resets_at: str = "00:00 UTC"


class ReindexResponse(BaseModel):
    """Embeddings made for one tender's passages that had none. Resumable: a rerun picks up what is still missing."""

    tender_id: UUID
    status: Literal["EMBEDDED", "NOT_EMBEDDED", "NOTHING_TO_DO", "BUDGET_PAUSED"]
    processed: int
    remaining: int | None = None
    embedding_error: str | None = None


class ConfirmAnswerResponse(BaseModel):
    answer_id: UUID
    status: Literal["CONFIRMED"] = "CONFIRMED"
    confirmed_by: UUID


class ModelCitation(BaseModel):
    chunk_id: UUID
    quote: str = Field(min_length=1, max_length=2000)


class ModelClaim(BaseModel):
    """A verbatim quote with an optional label. The quote is the evidence; the label names what it answers."""

    label: str | None = Field(default=None, max_length=200)
    citations: list[ModelCitation] = Field(default_factory=list, max_length=8)

    def display_text(self) -> str:
        """The claim's text: its label, or the quote itself when there is no label."""
        label = (self.label or "").strip()
        if label:
            return label
        return self.citations[0].quote.strip() if self.citations else ""


class ModelAnswer(BaseModel):
    """The model's answer, parsed strictly. A malformed answer is refused, not repaired."""

    claims: list[ModelClaim] = Field(default_factory=list, max_length=20)
    unanswered: list[str] = Field(default_factory=list, max_length=20)
    provider: str = ""
