"""Document Q&A on the ai-worker: embeddings, passage answers at temperature 0, and no embedding fallback."""

import json
import math
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app.main import app, get_llm_provider
from app.providers import CloudflareWorkersAIProvider, FallbackProvider, OfflineFixtureProvider
from app.schemas import AnswerPassagesRequest, PassageInput

CHUNK_ID = uuid4()
PASSAGE_TEXT = "Delivery is within 90 days of award. Payment follows acceptance of the goods."


def _request(question: str = "When is delivery due?") -> AnswerPassagesRequest:
    return AnswerPassagesRequest(
        question=question,
        passages=[PassageInput(chunk_id=CHUNK_ID, page=3, clause_ref="4.2", text=PASSAGE_TEXT)],
    )


def _cf_response(payload: dict) -> MagicMock:
    resp = MagicMock()
    resp.raise_for_status = MagicMock()
    resp.json.return_value = payload
    return resp


@pytest.mark.asyncio
async def test_offline_embedding_is_1024_unit_vector_and_stable() -> None:
    provider = OfflineFixtureProvider()
    first = await provider.embed(["pump", "valve"])
    second = await provider.embed(["pump"])
    assert len(first) == 2 and all(len(v) == 1024 for v in first)
    assert math.isclose(math.sqrt(sum(x * x for x in first[0])), 1.0, rel_tol=1e-9)
    assert first[0] == second[0]
    assert first[0] != first[1]


def test_embed_endpoint_returns_one_vector_per_text() -> None:
    app.dependency_overrides[get_llm_provider] = lambda: OfflineFixtureProvider()
    try:
        res = TestClient(app).post("/embed", json={"texts": ["a chunk", "a question"]})
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 200
    body = res.json()
    assert len(body["vectors"]) == 2 and body["dimensions"] == 1024 and body["provider"] == "offline_fixture"


def test_embed_endpoint_rejects_blank_text() -> None:
    app.dependency_overrides[get_llm_provider] = lambda: OfflineFixtureProvider()
    try:
        res = TestClient(app).post("/embed", json={"texts": ["   "]})
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_offline_answer_quotes_come_from_the_passage() -> None:
    answer = await OfflineFixtureProvider().answer_passages(_request())
    assert answer.claims
    for claim in answer.claims:
        for citation in claim.citations:
            assert citation.chunk_id == CHUNK_ID
            assert citation.quote in PASSAGE_TEXT


@pytest.mark.asyncio
async def test_cloudflare_embed_rejects_a_count_mismatch() -> None:
    provider = CloudflareWorkersAIProvider("acc", "tok", "@cf/meta/llama-3.1-8b-instruct")
    payload = {"result": {"data": [[0.0] * 768]}}
    with patch("httpx.AsyncClient.post", new=AsyncMock(return_value=_cf_response(payload))):
        with pytest.raises(ValueError, match="different number"):
            await provider.embed(["one", "two"])


@pytest.mark.asyncio
async def test_cloudflare_answer_runs_at_temperature_zero() -> None:
    provider = CloudflareWorkersAIProvider("acc", "tok", "@cf/meta/llama-3.1-8b-instruct")
    model_json = {
        "claims": [{"text": "Delivery is within 90 days.", "citations": [{"chunk_id": str(CHUNK_ID), "quote": "Delivery is within 90 days of award."}]}],
        "unanswered": ["penalty rate"],
    }
    post = AsyncMock(return_value=_cf_response({"result": {"response": model_json}}))
    with patch("httpx.AsyncClient.post", new=post):
        answer = await provider.answer_passages(_request())
    sent = post.call_args.kwargs["json"]
    assert sent["temperature"] == 0.0
    assert "ONLY" in sent["messages"][0]["content"]
    assert answer.unanswered == ["penalty rate"]
    assert answer.claims[0].citations[0].chunk_id == CHUNK_ID


@pytest.mark.asyncio
async def test_cloudflare_answer_with_a_bad_chunk_id_is_refused_for_fallback() -> None:
    provider = CloudflareWorkersAIProvider("acc", "tok", "@cf/meta/llama-3.1-8b-instruct")
    bad = {"claims": [{"text": "x", "citations": [{"chunk_id": "not-a-uuid", "quote": "x"}]}]}
    with patch("httpx.AsyncClient.post", new=AsyncMock(return_value=_cf_response({"result": {"response": bad}}))):
        with pytest.raises(ValueError):
            await provider.answer_passages(_request())


@pytest.mark.asyncio
async def test_embedding_never_falls_back_to_the_offline_fixture() -> None:
    primary = MagicMock()
    primary.name = "cloudflare"
    primary.embed = AsyncMock(side_effect=RuntimeError("down"))
    fallback = OfflineFixtureProvider()
    provider = FallbackProvider(primary, fallback)
    with pytest.raises(RuntimeError, match="down"):
        await provider.embed(["chunk"])
    primary.embed.assert_awaited_once()


def test_answer_payload_is_json_serialisable() -> None:
    # The core-api sends the request as JSON; the schema must round-trip it.
    payload = json.loads(_request().model_dump_json())
    assert payload["passages"][0]["chunk_id"] == str(CHUNK_ID)
