"""Quote-first answers, the reranker and rewrite calls, budget routes, and the token counts they report. No network."""

from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest

from app.config import AiWorkerSettings
from app.providers import (
    CLOUDFLARE_EMBEDDING_MODEL,
    CLOUDFLARE_RERANK_MODEL,
    CloudflareWorkersAIProvider,
    FallbackProvider,
    LLMProvider,
    OfflineFixtureProvider,
    get_provider,
)
from app.schemas import AnswerPassagesRequest, AnswerPassagesResponse, EMBEDDING_DIMENSIONS, PassageInput
from app.usage import _CALLS, record_usage, start_usage, usage_summary


class _Stub(OfflineFixtureProvider):
    """A provider under a chosen name that counts how often it answers."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.calls = 0

    async def answer_passages(self, request: AnswerPassagesRequest):
        self.calls += 1
        return AnswerPassagesResponse(provider=self.name)


def _settings(**overrides) -> AiWorkerSettings:
    base = {
        "ai_provider": "cloudflare",
        "ai_fallback_provider": "gemini",
        "cloudflare_account_id": "acc",
        "cloudflare_api_token": "tok",
        "gemini_api_key": "key",
    }
    return AiWorkerSettings(_env_file=None, **{**base, **overrides})


def _request() -> AnswerPassagesRequest:
    passage = PassageInput(chunk_id=uuid4(), page=2, clause_ref=None, text="The offer validity is 90 days from the deadline.")
    return AnswerPassagesRequest(question="How long is the offer valid?", passages=[passage])


def test_embedding_model_is_multilingual_and_1024_dimensional() -> None:
    assert CLOUDFLARE_EMBEDDING_MODEL == "@cf/baai/bge-m3"
    assert EMBEDDING_DIMENSIONS == 1024


def test_quote_first_prompt_asks_for_quote_then_label() -> None:
    from app.providers import _passage_prompts

    system, _ = _passage_prompts(_request())
    assert '"citations"' in system and '"label"' in system
    assert "quote comes first" in system
    assert "never contains a number, date, name or code" in system
    # A quote about another subject is not an answer: it goes to unanswered, and the label names the quote's subject.
    assert "is not an answer" in system and "not the wording of the question" in system


@pytest.mark.asyncio
async def test_offline_claims_carry_no_label_and_quote_only() -> None:
    answer = await OfflineFixtureProvider().answer_passages(_request())
    assert answer.claims and all(claim.label is None for claim in answer.claims)


@pytest.mark.asyncio
async def test_cloudflare_reranker_returns_scores_in_request_order() -> None:
    provider = CloudflareWorkersAIProvider("acc", "tok", "@cf/meta/llama-3.3-70b-instruct-fp8-fast")
    result = {"response": [{"id": 1, "score": 0.9}, {"id": 0, "score": 0.1}]}
    with patch.object(CloudflareWorkersAIProvider, "_run_model", AsyncMock(return_value=result)) as run:
        scores = await provider.rerank("offer validity", ["passage a", "passage b"])
    assert scores == [0.1, 0.9]
    assert run.call_args.args[0] == CLOUDFLARE_RERANK_MODEL


@pytest.mark.asyncio
async def test_cloudflare_reranker_refuses_a_missing_score() -> None:
    provider = CloudflareWorkersAIProvider("acc", "tok", "@cf/meta/llama-3.3-70b-instruct-fp8-fast")
    with patch.object(CloudflareWorkersAIProvider, "_run_model", AsyncMock(return_value={"response": [{"id": 0, "score": 0.5}]})):
        with pytest.raises(ValueError, match="did not score every passage once"):
            await provider.rerank("q", ["a", "b"])


@pytest.mark.asyncio
async def test_cloudflare_embedding_refuses_a_wrong_size() -> None:
    provider = CloudflareWorkersAIProvider("acc", "tok", "@cf/meta/llama-3.3-70b-instruct-fp8-fast")
    with patch.object(CloudflareWorkersAIProvider, "_run_model", AsyncMock(return_value={"data": [[0.0] * 768]})):
        with pytest.raises(ValueError, match="wrong size"):
            await provider.embed(["one"])


def test_usage_sums_calls_and_marks_estimates() -> None:
    start_usage()
    assert usage_summary() is None  # no call yet: a cache hit reports nothing
    record_usage("m", 100, 10, measured=True)
    record_usage("m", 50, 5, measured=False)
    summary = usage_summary()
    assert summary == {"model": "m", "input_tokens": 150, "output_tokens": 15, "calls": 2, "measured": False}


def test_no_call_means_no_usage() -> None:
    start_usage()
    _CALLS.set(None)
    assert usage_summary() is None


def test_unknown_route_is_refused() -> None:
    with pytest.raises(ValueError, match="Unsupported AI route"):
        get_provider(_settings(), "bogus")


def test_fallback_only_without_a_fallback_is_refused() -> None:
    with pytest.raises(RuntimeError, match="no answers are possible"):
        get_provider(_settings(ai_fallback_provider=""), "fallback_only")


def test_fallback_only_route_answers_from_the_fallback_alone() -> None:
    provider = get_provider(_settings(), "fallback_only")
    assert isinstance(provider, FallbackProvider) and provider._fallback_only is True


@pytest.mark.asyncio
async def test_fallback_only_never_calls_the_primary() -> None:
    primary = _Stub("cloudflare")
    fallback = _Stub("gemini")
    provider = FallbackProvider(primary, fallback, fallback_only=True)
    answer = await provider.answer_passages(_request())
    assert answer.provider == "gemini" and primary.calls == 0 and fallback.calls == 1


def test_cheapest_route_uses_the_cheap_model_when_configured() -> None:
    provider = get_provider(_settings(ai_fallback_provider="", cloudflare_cheap_ai_model="@cf/zai-org/glm-4.7-flash"), "cheapest")
    assert isinstance(provider, CloudflareWorkersAIProvider)
    assert provider._model == "@cf/zai-org/glm-4.7-flash"


def test_primary_route_is_the_configured_provider() -> None:
    provider = get_provider(_settings(ai_fallback_provider=""), "primary")
    assert isinstance(provider, CloudflareWorkersAIProvider)
    assert provider._model == "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
