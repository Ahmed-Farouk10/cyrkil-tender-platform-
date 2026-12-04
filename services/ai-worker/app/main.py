"""FastAPI entrypoint for the CYRKIL Isolated AI Sidecar Worker."""

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from pydantic import ValidationError

from app.config import settings
from app.guardrails import (
    ground_hs_evidence,
    verify_clause_citation,
    verify_grounded_answer,
    verify_hs_match_citation,
    verify_item,
)
from app.providers import AI_ROUTES, LLMProvider, get_provider
from app.usage import start_usage, usage_summary
from app.schemas import (
    AI_DISCLOSURE_TEXT,
    AnswerPassagesRequest,
    AnswerPassagesResponse,
    BidInputsRequest,
    BidInputsResponse,
    EmbedRequest,
    EmbedResponse,
    ExtractClausesRequest,
    ExtractClausesResponse,
    ExtractItemsRequest,
    ExtractItemsResponse,
    GroundedAskRequest,
    GroundedAskResponse,
    HsMatchRequest,
    HsMatchResponse,
    RerankRequest,
    RerankResponse,
    RewriteQueryRequest,
    RewriteQueryResponse,
    TranslateRequest,
    TranslateResponse,
)

app = FastAPI(title="CYRKIL AI Worker", version="0.1.0")


@app.exception_handler(ValidationError)
async def pydantic_validation_exception_handler(
    _request: Request,
    exc: ValidationError,
) -> JSONResponse:
    """Return 422 Unprocessable Entity when provider outputs fail strict schema validation."""
    return JSONResponse(status_code=422, content={"detail": exc.errors()})


def get_llm_provider(request: Request) -> LLMProvider:
    """The provider for this request. core-api names the budget route in X-AI-Route; absent means primary."""
    route = request.headers.get("X-AI-Route", "primary")
    if route not in AI_ROUTES:
        raise HTTPException(status_code=400, detail=f"Unknown X-AI-Route: {route}")
    return get_provider(settings, route)


@app.get("/metrics", include_in_schema=False)
async def metrics() -> Response:
    """Prometheus scrape endpoint (guardrail rejection counter)."""
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    """Liveness check returning active provider name."""
    return {"status": "ok", "provider": settings.ai_provider}


@app.post("/extract/clauses", response_model=ExtractClausesResponse)
async def extract_clauses(
    payload: ExtractClausesRequest,
    provider: LLMProvider = Depends(get_llm_provider),
) -> ExtractClausesResponse:
    """Extract tender clauses and enforce deterministic citation & confidence guardrails."""
    raw_clauses = await provider.extract_clauses(payload)
    verified = [
        verify_clause_citation(clause, payload.source_pages) for clause in raw_clauses
    ]
    return ExtractClausesResponse(
        document_version_id=payload.document_version_id,
        clauses=verified,
        provider=provider.answered_by,
        ai_disclosure=AI_DISCLOSURE_TEXT,
    )


@app.post("/extract/hs-match", response_model=HsMatchResponse)
async def extract_hs_match(
    payload: HsMatchRequest,
    provider: LLMProvider = Depends(get_llm_provider),
) -> HsMatchResponse:
    """Match HS and CPV codes for a cited clause and enforce citation guardrails."""
    raw_match = await provider.match_hs_code(payload)
    grounded = ground_hs_evidence(raw_match, payload.source_text, payload.requirements, payload.candidate_product)
    checked = verify_hs_match_citation(grounded, source_text=payload.source_text)
    return checked.model_copy(update={"provider": provider.answered_by})


@app.post("/extract/items", response_model=ExtractItemsResponse)
async def extract_items(
    payload: ExtractItemsRequest,
    provider: LLMProvider = Depends(get_llm_provider),
) -> ExtractItemsResponse:
    """Break a tender document down into items; every field needs its own verbatim quote."""
    raw_items = await provider.extract_items(payload)
    return ExtractItemsResponse(
        document_version_id=payload.document_version_id,
        items=[verify_item(item, payload.document_version_id, payload.source_pages) for item in raw_items],
        provider=provider.answered_by,
        ai_disclosure=AI_DISCLOSURE_TEXT,
    )


@app.post("/translate", response_model=TranslateResponse)
async def translate_text(
    payload: TranslateRequest,
    provider: LLMProvider = Depends(get_llm_provider),
) -> TranslateResponse:
    """Translate tender text across EN/FR/AR while preserving clause references."""
    translated = await provider.translate(payload)
    return translated.model_copy(update={"provider": provider.answered_by})


@app.post("/ask-grounded", response_model=GroundedAskResponse)
async def ask_grounded(
    payload: GroundedAskRequest,
    provider: LLMProvider = Depends(get_llm_provider),
) -> GroundedAskResponse:
    """Answer a procurement question strictly from supplied live notices with zero hallucination."""
    if not payload.notices:
        answer, cited, rejected, status = verify_grounded_answer("", [])
        return GroundedAskResponse(
            question=payload.question,
            answer=answer,
            grounding_status=status,  # type: ignore[arg-type]
            cited_refs=cited,
            rejected_ungrounded_refs=rejected,
            provider=provider.answered_by,
            ai_disclosure=AI_DISCLOSURE_TEXT,
        )

    raw_answer = await provider.answer_grounded(payload)
    answer, cited, rejected, status = verify_grounded_answer(raw_answer, payload.notices)
    return GroundedAskResponse(
        question=payload.question,
        answer=answer,
        grounding_status=status,  # type: ignore[arg-type]
        cited_refs=cited,
        rejected_ungrounded_refs=rejected,
        provider=provider.answered_by,
        ai_disclosure=AI_DISCLOSURE_TEXT,
    )


@app.post("/embed", response_model=EmbedResponse)
async def embed_texts(
    payload: EmbedRequest,
    provider: LLMProvider = Depends(get_llm_provider),
) -> EmbedResponse:
    """Embed document chunks and questions, one 1024-dimension vector per text, in order."""
    start_usage()
    vectors = await provider.embed(payload.texts)
    return EmbedResponse(vectors=vectors, provider=provider.answered_by, usage=usage_summary())


@app.post("/rerank", response_model=RerankResponse)
async def rerank_passages(
    payload: RerankRequest,
    provider: LLMProvider = Depends(get_llm_provider),
) -> RerankResponse:
    """Score candidate passages against the question. Scores only: the reranker writes no text."""
    start_usage()
    scores = await provider.rerank(payload.question, payload.passages)
    return RerankResponse(scores=scores, provider=provider.answered_by, usage=usage_summary())


@app.post("/rewrite-query", response_model=RewriteQueryResponse)
async def rewrite_query(
    payload: RewriteQueryRequest,
    provider: LLMProvider = Depends(get_llm_provider),
) -> RewriteQueryResponse:
    """Search keywords for a question, used only to retrieve passages again. Never shown, never an answer."""
    start_usage()
    keywords = await provider.rewrite_query(payload.question)
    return RewriteQueryResponse(keywords=keywords[:200], provider=provider.answered_by, usage=usage_summary())


@app.post("/ask-documents", response_model=AnswerPassagesResponse)
async def ask_documents(
    payload: AnswerPassagesRequest,
    provider: LLMProvider = Depends(get_llm_provider),
) -> AnswerPassagesResponse:
    """Answer from the given passages only. Core-api verifies every quote before anything is shown."""
    start_usage()
    answer = await provider.answer_passages(payload)
    return answer.model_copy(update={"provider": provider.answered_by, "usage": usage_summary()})


@app.post("/extract/bid-inputs", response_model=BidInputsResponse)
async def extract_bid_inputs(
    payload: BidInputsRequest,
    provider: LLMProvider = Depends(get_llm_provider),
) -> BidInputsResponse:
    """Propose bid inputs from the given passages only. Core-api verifies every quote before anything is stored."""
    answer = await provider.extract_bid_inputs(payload)
    return answer.model_copy(update={"provider": provider.answered_by})
