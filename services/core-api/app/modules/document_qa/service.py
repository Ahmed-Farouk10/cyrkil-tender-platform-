"""Document Q&A: index an uploaded document into passages, answer a question from them, and record a human's confirmation.

The model proposes claims; verify_claims decides what is shown. A question is answered in one pass: fused candidates,
reranked, the best six given to the model. If that pass abstains, the question is rewritten once into search keywords and
answered again. Every model call is priced in neurons against the account's daily budget, and every answer is audited
with the question, the passages it used, the provider, the neurons and the verified and dropped counts. A verified answer
is cached per tender version; a cache hit costs nothing and is audited as one. Confirmation is a separate audited act.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID, uuid4

import httpx
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.ai_client import AiWorkerClient
from app.core.idempotency import IdempotencyService
from app.db.models import DocumentChunk, Tender
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.document_qa.budget import Route, neurons_for, route_for, tenant_share
from app.modules.document_qa.chunking import chunk_pages
from app.modules.document_qa.repository import Candidate, DocumentQaRepository
from app.modules.document_qa.retrieval import (
    lexical_query,
    normalise_question,
    reciprocal_rank_fusion,
    rerank_order,
)
from app.modules.document_qa.schemas import (
    AI_DISCLOSURE,
    EMBEDDING_DIMENSIONS,
    AiUsageOut,
    AskRequest,
    AskResponse,
    CitationOut,
    ClaimOut,
    ConfirmAnswerResponse,
    IndexDocumentResponse,
    ModelAnswer,
    ReindexResponse,
    SourceOut,
)
from app.modules.document_qa.verifier import (
    MIN_RELEVANCE,
    Citation,
    Claim,
    Verification,
    compose_answer,
    compose_paused,
    missing_names,
    unmatched_topics,
    verify_claims,
)
from app.modules.governance.repository import GovernanceRepository
from app.modules.items.documents import text_pages

ANSWERED_ACTION = "DOCUMENT_QA_ANSWERED"
CONFIRMED_ACTION = "DOCUMENT_QA_CONFIRMED"
REINDEXED_ACTION = "DOCUMENT_CHUNKS_REINDEXED"
# Candidates taken from each retrieval method; the best RERANK_TOP of their fusion are reranked; PASSAGES_FOR_MODEL go
# to the model.
CANDIDATES_PER_METHOD = 20
RERANK_TOP = 20
PASSAGES_FOR_MODEL = 6
EMBED_BATCH = 32
# The AI worker did not answer usably. Passages are kept, and the question is answered as "I don't know".
PROVIDER_ERRORS = (httpx.HTTPError, RuntimeError, ValueError, KeyError, TypeError, ValidationError)
_ROUTE_HEADER = {"PRIMARY": "primary", "CHEAPEST": "cheapest", "FALLBACK_ONLY": "fallback_only"}
# Stored with a verified answer, but not part of it: each cache hit gets its own id, cost and audit line.
_PER_REQUEST_FIELDS = {"answer_id", "cache_hit", "neurons"}


@dataclass
class _Spend:
    """Neurons and model calls the AI workers reported for one request."""

    neurons: int = 0
    calls: int = 0

    def add(self, usage: dict[str, Any] | None) -> None:
        if not usage or not usage.get("calls"):
            return
        self.neurons += neurons_for(usage["model"], usage["input_tokens"], usage["output_tokens"])
        self.calls += int(usage["calls"])


@dataclass
class _Pass:
    """One pass over the documents: the passages it retrieved, and what the model claimed from them."""

    sources: list[Candidate]
    best: float
    embedding_status: str
    kept: list[Claim]
    dropped: int
    unanswered: list[str]
    answered_by: str | None
    # The model was asked and did not answer usably.
    failed: bool = False
    # The budget was spent and the fallback did not answer either.
    paused: bool = False


def _today() -> date:
    return datetime.now(UTC).date()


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
        route = await self._route(session, tenant_id)
        spend = _Spend()
        status, error = await self._embed_missing(chunks, route, spend)
        await self._spend(session, tenant_id, spend)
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
            {"chunks": len(chunks), "embedded_chunks": embedded, "embedding_status": status, "neurons": spend.neurons},
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def reindex_tender(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        actor_id: UUID | None,
        idempotency_key: str | None = None,
        batch: int = EMBED_BATCH,
    ) -> ReindexResponse:
        """Embed the passages of one tender that have no embedding, in batches. Each batch is committed on its own, so
        an interrupted run resumes where it stopped. Refused, not spent, while the daily budget is used up.
        actor_id is None when a maintenance script runs it: then nothing is audited (only derived vectors change)."""
        endpoint = f"POST:/api/v1/tenders/{tender_id}/reindex-embeddings"
        request_hash = self._idempotency.compute_request_hash({})
        await set_tenant_context(session, tenant_id)
        if actor_id is not None:
            await self._authorize(session, tenant_id, actor_id)
        if idempotency_key is not None:
            cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
            if cached is not None:
                return ReindexResponse.model_validate(cached)
        await self._require_tender(session, tenant_id, tender_id)
        route = await self._route(session, tenant_id)
        if route == "FALLBACK_ONLY":
            return ReindexResponse(tender_id=tender_id, status="BUDGET_PAUSED", processed=0, remaining=None)
        processed = 0
        status = "NOTHING_TO_DO"
        error: str | None = None
        while True:
            chunks = list(await self._repository.chunks_missing_embedding(session, tenant_id, tender_id, batch))
            if not chunks:
                break
            spend = _Spend()
            status, error = await self._embed_missing(chunks, route, spend)
            await self._spend(session, tenant_id, spend)
            embedded = sum(1 for chunk in chunks if chunk.embedding is not None)
            processed += embedded
            if status != "EMBEDDED" or embedded == 0:
                break  # the service did not answer: stop here, the next run resumes from the same place
            await session.commit()
        if actor_id is not None and processed:
            await self._record(
                session, tenant_id, actor_id, tender_id, REINDEXED_ACTION, "tender", tender_id, {"processed": processed}
            )
        await session.commit()
        remaining = len(list(await self._repository.chunks_missing_embedding(session, tenant_id, tender_id, 10_000)))
        result = ReindexResponse(
            tender_id=tender_id, status=status, processed=processed, remaining=remaining, embedding_error=error
        )
        if idempotency_key is not None:
            await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def usage_today(self, session: AsyncSession, tenant_id: UUID) -> AiUsageOut:
        """Today's spend for the account and this tenant, against the ceiling. Shows no other tenant's figures."""
        await set_tenant_context(session, tenant_id)
        day = _today()
        (account_neurons, account_calls), (tenant_neurons, _) = await self._repository.usage_today(session, tenant_id, day)
        ceiling = settings.ai_daily_neuron_budget
        share = tenant_share(ceiling, settings.ai_tenant_neuron_share)
        return AiUsageOut(
            day=day,
            neurons_used=account_neurons,
            calls=account_calls,
            ceiling=ceiling,
            percent_used=round(100 * account_neurons / ceiling, 1) if ceiling > 0 else 100.0,
            tenant_neurons_used=tenant_neurons,
            tenant_share=share,
            route=route_for(account_neurons, tenant_neurons, ceiling, share),
        )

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
            return AskResponse.model_validate(cached)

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

        corpus = await self._repository.corpus_fingerprint(session, tenant_id, version.id)
        question_key = f"{corpus}|{normalise_question(payload.question)}"
        cached_body = await self._repository.cached_answer(session, tenant_id, version.id, question_key)
        if cached_body is not None:
            return await self._from_cache(
                session, tenant_id, actor_id, tender_id, idempotency_key, endpoint, request_hash, cached_body
            )

        route = await self._route(session, tenant_id)
        spend = _Spend()
        first = await self._pass(session, tenant_id, version.id, payload.question, payload.question, route, spend)
        final = first
        retried = False
        # One retry at most, and never at the limit: a second pass there would only spend what is left.
        if self._abstained(first) and route != "FALLBACK_ONLY":
            keywords = await self._rewrite(payload.question, route, spend)
            if keywords:
                final = await self._pass(session, tenant_id, version.id, payload.question, keywords, route, spend)
                retried = True

        if final.paused:
            composed = compose_paused(searched)
        else:
            composed = compose_answer(
                final.kept,
                final.unanswered if final.kept else [],
                final.best,
                searched,
                missing=[
                    *missing_names(payload.question, [candidate.text for candidate in final.sources]),
                    *unmatched_topics(payload.question, final.kept),
                ],
            )
        unanswered = final.unanswered if final.kept else []

        answer_id = uuid4()
        result = AskResponse(
            answer_id=answer_id,
            status=composed.status,
            answer=composed.text,
            claims=[
                ClaimOut(text=c.text, citations=[CitationOut(chunk_id=ci.chunk_id, quote=ci.quote) for ci in c.citations])
                for c in final.kept
            ],
            unanswered=unanswered,
            sources=[_source(candidate) for candidate in final.sources],
            searched=searched,
            tender_version_id=version.id,
            verified_count=len(final.kept),
            dropped_count=final.dropped,
            answered_by=final.answered_by,
            embedding_status=final.embedding_status,
            ai_disclosure=AI_DISCLOSURE,
            retried=retried,
            cache_hit=False,
            neurons=spend.neurons,
        )
        await self._spend(session, tenant_id, spend)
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
                "status": result.status,
                "tender_version_id": str(version.id),
                "chunk_ids": [str(candidate.id) for candidate in final.sources],
                "answered_by": result.answered_by,
                "verified_count": result.verified_count,
                "dropped_count": result.dropped_count,
                "claims": [claim.model_dump(mode="json") for claim in result.claims],
                "unanswered": unanswered,
                "embedding_status": result.embedding_status,
                "cache_hit": False,
                "retried": retried,
                "route": route,
                "neurons": spend.neurons,
                "calls": spend.calls,
            },
        )
        # Only an answer the models really gave is kept: a paused or failed answer would otherwise be served later.
        if not (first.failed or final.failed or final.paused):
            body = result.model_dump(mode="json", exclude=_PER_REQUEST_FIELDS)
            await self._repository.store_cached_answer(session, tenant_id, version.id, question_key, body)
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
        if answer.payload_json.get("status") in ("ABSTAINED", "PAUSED"):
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

    async def _from_cache(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        endpoint: str,
        request_hash: str,
        cached_body: dict[str, Any],
    ) -> AskResponse:
        """A verified answer served again: no model call, no neurons, and an audit line that says so."""
        answer_id = uuid4()
        result = AskResponse.model_validate({**cached_body, "answer_id": answer_id, "cache_hit": True, "neurons": 0})
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            ANSWERED_ACTION,
            "document_answer",
            answer_id,
            {
                "question_key_cached": True,
                "status": result.status,
                "tender_version_id": str(result.tender_version_id),
                "chunk_ids": [str(source.chunk_id) for source in result.sources],
                "answered_by": result.answered_by,
                "verified_count": result.verified_count,
                "dropped_count": result.dropped_count,
                "claims": [claim.model_dump(mode="json") for claim in result.claims],
                "unanswered": result.unanswered,
                "embedding_status": result.embedding_status,
                "cache_hit": True,
                "neurons": 0,
                "calls": 0,
            },
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def _pass(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        version_id: UUID,
        question: str,
        retrieval_text: str,
        route: Route,
        spend: _Spend,
    ) -> _Pass:
        """Retrieve for `retrieval_text` (the question, or its keywords on the retry), rerank by the question, ask the
        model for `question`, and verify what it claims."""
        query = lexical_query(retrieval_text)
        lexical = (
            await self._repository.lexical_candidates(session, tenant_id, version_id, query, CANDIDATES_PER_METHOD)
            if query
            else []
        )
        vector = await self._question_vector(retrieval_text, route, spend)
        semantic = (
            await self._repository.semantic_candidates(session, tenant_id, version_id, vector, CANDIDATES_PER_METHOD)
            if vector is not None
            else []
        )
        by_id = {candidate.id: candidate for candidate in [*semantic, *lexical]}
        fused = [passage_id for passage_id, _ in reciprocal_rank_fusion([[c.id for c in semantic], [c.id for c in lexical]])]
        candidates = [by_id[passage_id] for passage_id in fused[:RERANK_TOP]]
        scores = await self._rerank(question, candidates, route, spend) if len(candidates) > 1 else None
        sources = rerank_order(candidates, scores)[:PASSAGES_FOR_MODEL]
        best = max((candidate.rank for candidate in lexical), default=0.0)
        result = _Pass(
            sources=sources,
            best=best,
            embedding_status="EMBEDDED" if semantic else "FTS_ONLY",
            kept=[],
            dropped=0,
            unanswered=[],
            answered_by=None,
        )
        if not (sources and best >= MIN_RELEVANCE):
            return result

        model = await self._ask_model(question, sources, route, spend)
        if model is None:
            result.failed = True
            result.paused = route == "FALLBACK_ONLY"
            return result
        verification: Verification = verify_claims(
            [_claim(c) for c in model.claims], {candidate.id: candidate.text for candidate in sources}
        )
        result.kept = verification.kept
        result.dropped = verification.dropped
        result.unanswered = list(model.unanswered)
        result.answered_by = model.provider or None
        return result

    def _abstained(self, outcome: _Pass) -> bool:
        return not outcome.failed and (not outcome.kept or outcome.best < MIN_RELEVANCE)

    async def _route(self, session: AsyncSession, tenant_id: UUID) -> Route:
        (account_neurons, _), (tenant_neurons, _) = await self._repository.usage_today(session, tenant_id, _today())
        share = tenant_share(settings.ai_daily_neuron_budget, settings.ai_tenant_neuron_share)
        return route_for(account_neurons, tenant_neurons, settings.ai_daily_neuron_budget, share)

    async def _spend(self, session: AsyncSession, tenant_id: UUID, spend: _Spend) -> None:
        if spend.calls:
            await self._repository.add_usage(session, tenant_id, _today(), spend.neurons, spend.calls)

    async def _embed_missing(
        self, chunks: list[DocumentChunk], route: Route, spend: _Spend
    ) -> tuple[str, str | None]:
        missing = [chunk for chunk in chunks if chunk.embedding is None]
        if not missing:
            return "EMBEDDED", None
        try:
            for start in range(0, len(missing), EMBED_BATCH):
                batch = missing[start : start + EMBED_BATCH]
                for chunk, vector in zip(batch, await self._embed([c.text for c in batch], route, spend), strict=True):
                    chunk.embedding = vector
        except PROVIDER_ERRORS as exc:
            return "NOT_EMBEDDED", f"The embedding service did not answer ({type(exc).__name__})."
        return "EMBEDDED", None

    async def _embed(self, texts: list[str], route: Route, spend: _Spend) -> list[list[float]]:
        body = await self._ai.embed({"texts": texts}, route=_ROUTE_HEADER[route])
        spend.add(body.get("usage"))
        vectors = body["vectors"]
        if len(vectors) != len(texts) or any(len(v) != EMBEDDING_DIMENSIONS for v in vectors):
            raise ValueError("embedding count or size does not match the request")
        return vectors

    async def _question_vector(self, text: str, route: Route, spend: _Spend) -> list[float] | None:
        try:
            return (await self._embed([text], route, spend))[0]
        except PROVIDER_ERRORS:
            return None

    async def _rerank(
        self, question: str, candidates: list[Candidate], route: Route, spend: _Spend
    ) -> list[float] | None:
        """One score per candidate, or None: the fused order then stands, and the answer is not held up by the reranker."""
        try:
            body = await self._ai.rerank(
                {"question": question, "passages": [c.text for c in candidates]}, route=_ROUTE_HEADER[route]
            )
            spend.add(body.get("usage"))
            scores = [float(score) for score in body["scores"]]
        except PROVIDER_ERRORS:
            return None
        return scores if len(scores) == len(candidates) else None

    async def _rewrite(self, question: str, route: Route, spend: _Spend) -> str:
        """Search keywords for the retry, or "" when none could be made. They only find passages; they are never shown."""
        try:
            body = await self._ai.rewrite_query({"question": question}, route=_ROUTE_HEADER[route])
            spend.add(body.get("usage"))
            return str(body.get("keywords") or "").strip()
        except PROVIDER_ERRORS:
            return ""

    async def _ask_model(
        self, question: str, sources: list[Candidate], route: Route, spend: _Spend
    ) -> ModelAnswer | None:
        """The model's claims from the passages, or None when it did not answer usable JSON."""
        payload = {
            "question": question,
            "passages": [
                {"chunk_id": str(c.id), "page": c.page, "clause_ref": c.clause_ref, "text": c.text} for c in sources
            ],
        }
        try:
            body = await self._ai.ask_documents(payload, route=_ROUTE_HEADER[route])
            spend.add(body.get("usage"))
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
        text=model_claim.display_text().strip(),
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
