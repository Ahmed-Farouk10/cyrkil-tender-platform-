"""Request and response shapes of document Q&A. Every answer is AI output: each claim carries the quotes it was verified by."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

EMBEDDING_DIMENSIONS = 768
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
    status: Literal["ANSWERED", "PARTIAL", "ABSTAINED"]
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


class ConfirmAnswerResponse(BaseModel):
    answer_id: UUID
    status: Literal["CONFIRMED"] = "CONFIRMED"
    confirmed_by: UUID


class ModelCitation(BaseModel):
    chunk_id: UUID
    quote: str = Field(min_length=1, max_length=2000)


class ModelClaim(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    citations: list[ModelCitation] = Field(default_factory=list, max_length=8)


class ModelAnswer(BaseModel):
    """The model's answer, parsed strictly. A malformed answer is refused, not repaired."""

    claims: list[ModelClaim] = Field(default_factory=list, max_length=20)
    unanswered: list[str] = Field(default_factory=list, max_length=20)
    provider: str = ""
