"""Document Q&A: index an uploaded document into passages, answer a question from them, and record a human's confirmation.

The model proposes claims; verify_claims decides what is shown. Every answer is audited with the question, the passages
it used, the provider and the verified and dropped counts. Confirmation is a separate audited act by a person.
"""

from typing import Any
from uuid import UUID, uuid4

import httpx
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ai_client import AiWorkerClient
from app.core.idempotency import IdempotencyService
from app.db.models import DocumentChunk, Tender
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.document_qa.chunking import chunk_pages
from app.modules.document_qa.repository import Candidate, DocumentQaRepository
from app.modules.document_qa.retrieval import lexical_query, reciprocal_rank_fusion
from app.modules.document_qa.schemas import (
    AI_DISCLOSURE,
    EMBEDDING_DIMENSIONS,
    AskRequest,
    AskResponse,
    CitationOut,
    ClaimOut,
    ConfirmAnswerResponse,
    IndexDocumentResponse,
    ModelAnswer,
    SourceOut,
)
from app.modules.document_qa.verifier import (
    ABSTAIN_TEXT,
    MIN_RELEVANCE,
    Citation,
    Claim,
    compose_answer,
    missing_names,
    verify_claims,
)
from app.modules.governance.repository import GovernanceRepository
from app.modules.items.documents import text_pages

ANSWERED_ACTION = "DOCUMENT_QA_ANSWERED"
CONFIRMED_ACTION = "DOCUMENT_QA_CONFIRMED"
# Candidates taken from each retrieval method, and passages given to the model.
CANDIDATES_PER_METHOD = 20
PASSAGES_FOR_MODEL = 8
EMBED_BATCH = 32
# The AI worker did not answer usably. Passages are kept, and the question is answered as "I don't know".
PROVIDER_ERRORS = (httpx.HTTPError, RuntimeError, ValueError, KeyError, ValidationError)


class DocumentQaService:
    def __init__(
        self,
        repository: DocumentQaRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
        ai: AiWorkerClient | None = None,
    ) -> None:
        self._repository = repository or DocumentQaRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()
        self._ai = ai or AiWorkerClient()

    async def index_document(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        document_id: UUID,
        idempotency_key: str,
    ) -> IndexDocumentResponse:
        """Split an uploaded document into passages and embed them. Safe to repeat: only missing embeddings are made."""
        endpoint = f"POST:/api/v1/tenders/{tender_id}/documents/{document_id}/index"
        request_hash = self._idempotency.compute_request_hash({})
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return IndexDocumentResponse.model_validate(cached)

        await self._require_tender(session, tenant_id, tender_id)
        document = await self._repository.get_document(session, tenant_id, tender_id, document_id)
        if document is None:
            raise HTTPException(status_code=404, detail="Document not found on this tender.")
        if not document.extracted_text:
            raise HTTPException(status_code=422, detail={"code": "NO_TEXT", "message": "This document has no text to index."})

        chunks = list(await self._repository.chunks_of_document(session, tenant_id, document.id))
        if not chunks:
            chunks = list(
                self._repository.add_chunks(session, tenant_id, document, chunk_pages(text_pages(document.extracted_text)))
            )
        status, error = await self._embed_missing(chunks)
        embedded = sum(1 for chunk in chunks if chunk.embedding is not None)
        result = IndexDocumentResponse(
            document_id=document.id,
            tender_version_id=document.tender_version_id,
            chunks=len(chunks),
            embedded_chunks=embedded,
            embedding_status=status,
            embedding_error=error,
        )
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            "DOCUMENT_CHUNKS_INDEXED",
            "tender_document",
            document.id,
            {"chunks": len(chunks), "embedded_chunks": embedded, "embedding_status": status},
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def ask(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: AskRequest,
    ) -> AskResponse:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/ask"
        request_hash = self._idempotency.compute_request_hash(payload.model_dump(mode="json"))
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            result = AskResponse.model_validate(cached)
            if result.status == "ABSTAINED":
                return result.model_copy(update={"answer": ABSTAIN_TEXT, "claims": [], "unanswered": [], "verified_count": 0})
            return result

        tender = await self._require_tender(session, tenant_id, tender_id)
        version_id = payload.tender_version_id or tender.current_version_id
        version = await self._repository.get_version(session, tenant_id, tender_id, version_id) if version_id else None
        if version is None:
            raise HTTPException(status_code=404, detail="Tender version not found.")
        documents = await self._repository.documents_of_version(session, tenant_id, version.id)
        searched = (
            ", ".join(f"{d.filename} (version {version.version_number})" for d in documents)
            if documents
            else f"no documents on version {version.version_number}"
        )

        query = lexical_query(payload.question)
        lexical = (
            await self._repository.lexical_candidates(session, tenant_id, version.id, query, CANDIDATES_PER_METHOD)
            if query
            else []
        )
        vector = await self._question_vector(payload.question)
        semantic = (
            await self._repository.semantic_candidates(session, tenant_id, version.id, vector, CANDIDATES_PER_METHOD)
            if vector is not None
            else []
        )
        by_id = {candidate.id: candidate for candidate in [*semantic, *lexical]}
        ranked = reciprocal_rank_fusion([[c.id for c in semantic], [c.id for c in lexical]])
        sources = [by_id[passage_id] for passage_id, _ in ranked[:PASSAGES_FOR_MODEL]]
        best_score = max((candidate.rank for candidate in lexical), default=0.0)
        embedding_status = "EMBEDDED" if semantic else "FTS_ONLY"

        claims: list[Claim] = []
        unanswered: list[str] = []
        answered_by: str | None = None
        if sources and best_score >= MIN_RELEVANCE:
            model = await self._ask_model(payload.question, sources)
            if model is not None:
                answered_by = model.provider or None
                claims = [_claim(c) for c in model.claims]
                unanswered = list(model.unanswered)
        verification = verify_claims(claims, {candidate.id: candidate.text for candidate in sources})
        composed = compose_answer(
            verification.kept,
            unanswered,
            best_score,
            searched,
            missing=missing_names(payload.question, [candidate.text for candidate in sources]),
        )
        visible_claims = verification.kept if composed.status != "ABSTAINED" else []
        kept_unanswered: list[str] = []

        answer_id = uuid4()
        result = AskResponse(
            answer_id=answer_id,
            status=composed.status,
            answer=composed.text,
            claims=[
                ClaimOut(text=c.text, citations=[CitationOut(chunk_id=ci.chunk_id, quote=ci.quote) for ci in c.citations])
                for c in visible_claims
            ],
            unanswered=kept_unanswered,
            sources=[_source(candidate) for candidate in sources],
            searched=searched,
            tender_version_id=version.id,
            verified_count=len(visible_claims),
            dropped_count=verification.dropped,
            answered_by=answered_by,
            embedding_status=embedding_status,
            ai_disclosure=AI_DISCLOSURE,
        )
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            ANSWERED_ACTION,
            "document_answer",
            answer_id,
            {
                "question": payload.question,
                "status": composed.status,
                "tender_version_id": str(version.id),
                "chunk_ids": [str(candidate.id) for candidate in sources],
                "answered_by": answered_by,
                "verified_count": result.verified_count,
                "dropped_count": result.dropped_count,
                "claims": [claim.model_dump(mode="json") for claim in result.claims],
                "unanswered": kept_unanswered,
                "embedding_status": embedding_status,
            },
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def confirm(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        answer_id: UUID,
        idempotency_key: str,
    ) -> ConfirmAnswerResponse:
        """A person confirms an answer that showed claims. Audited; an abstention has nothing to confirm."""
        endpoint = f"POST:/api/v1/tenders/{tender_id}/ask/{answer_id}/confirm"
        request_hash = self._idempotency.compute_request_hash({})
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return ConfirmAnswerResponse.model_validate(cached)

        await self._require_tender(session, tenant_id, tender_id)
        answer = await self._repository.audit_entry(session, tenant_id, tender_id, ANSWERED_ACTION, answer_id)
        if answer is None:
            raise HTTPException(status_code=404, detail="Answer not found on this tender.")
        if answer.payload_json.get("status") == "ABSTAINED":
            raise HTTPException(status_code=422, detail="There is nothing to confirm: the answer was 'I don't know'.")
        if await self._repository.audit_entry(session, tenant_id, tender_id, CONFIRMED_ACTION, answer_id):
            raise HTTPException(status_code=409, detail="This answer is already confirmed.")

        result = ConfirmAnswerResponse(answer_id=answer_id, confirmed_by=actor_id)
        await self._record(session, tenant_id, actor_id, tender_id, CONFIRMED_ACTION, "document_answer", answer_id, {
            "answer_id": str(answer_id),
        })
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def _embed_missing(self, chunks: list[DocumentChunk]) -> tuple[str, str | None]:
        missing = [chunk for chunk in chunks if chunk.embedding is None]
        if not missing:
            return "EMBEDDED", None
        try:
            for start in range(0, len(missing), EMBED_BATCH):
                batch = missing[start : start + EMBED_BATCH]
                for chunk, vector in zip(batch, await self._embed([c.text for c in batch]), strict=True):
                    chunk.embedding = vector
        except PROVIDER_ERRORS as exc:
            return "NOT_EMBEDDED", f"The embedding service did not answer ({type(exc).__name__})."
        return "EMBEDDED", None

    async def _embed(self, texts: list[str]) -> list[list[float]]:
        body = await self._ai.embed({"texts": texts})
        vectors = body["vectors"]
        if len(vectors) != len(texts) or any(len(v) != EMBEDDING_DIMENSIONS for v in vectors):
            raise ValueError("embedding count or size does not match the request")
        return vectors

    async def _question_vector(self, question: str) -> list[float] | None:
        try:
            return (await self._embed([question]))[0]
        except PROVIDER_ERRORS:
            return None

    async def _ask_model(self, question: str, sources: list[Candidate]) -> ModelAnswer | None:
        """The model's claims from the passages, or None when it did not answer usable JSON."""
        payload = {
            "question": question,
            "passages": [
                {"chunk_id": str(c.id), "page": c.page, "clause_ref": c.clause_ref, "text": c.text} for c in sources
            ],
        }
        try:
            body = await self._ai.ask_documents(payload)
            return ModelAnswer.model_validate(body)
        except PROVIDER_ERRORS:
            return None

    async def _require_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender:
        tender = await self._repository.get_tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        return tender

    async def _authorize(self, session: AsyncSession, tenant_id: UUID, actor_id: UUID) -> None:
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})

    async def _cached(
        self, session: AsyncSession, tenant_id: UUID, idempotency_key: str, endpoint: str, request_hash: str
    ) -> dict[str, Any] | None:
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        return cached["body"] if cached is not None else None

    async def _save_response(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        idempotency_key: str,
        endpoint: str,
        request_hash: str,
        body: dict[str, Any],
    ) -> None:
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=body,
        )

    async def _record(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        action: str,
        entity_type: str,
        entity_id: UUID,
        payload: dict[str, Any],
    ) -> None:
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            payload={"entity_id": str(entity_id), **payload},
        )


def _claim(model_claim) -> Claim:
    return Claim(
        text=model_claim.text.strip(),
        citations=tuple(Citation(chunk_id=c.chunk_id, quote=c.quote) for c in model_claim.citations),
    )


def _source(candidate: Candidate) -> SourceOut:
    return SourceOut(
        chunk_id=candidate.id,
        document_id=candidate.document_id,
        document_name=candidate.document_name,
        page=candidate.page,
        clause_ref=candidate.clause_ref,
        text=candidate.text,
    )
