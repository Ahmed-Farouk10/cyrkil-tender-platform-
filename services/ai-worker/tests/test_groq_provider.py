"""Groq transport, key cooldowns, and the existing provider fallback contract."""

import json
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import AiWorkerSettings, GROQ_DEFAULT_MODEL
from app.main import app, get_llm_provider
from app.providers import DATA_CLOSE, DATA_OPEN, GROQ_CHAT_URL, GroqProvider, get_provider
from app.schemas import AnswerPassagesRequest, PassageInput

KEYS = ("test-groq-first-secret", "test-groq-second-secret")
REQUEST = AnswerPassagesRequest(
    question="When is delivery due?",
    passages=[PassageInput(chunk_id=uuid4(), page=1, clause_ref="1", text="Delivery is due today.")],
)
ANSWER = {"claims": [{"text": "Today", "citations": [
    {"chunk_id": str(REQUEST.passages[0].chunk_id), "quote": "Delivery is due today."}
]}], "unanswered": []}


def completion(payload: dict) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(payload)}}]})


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [401, 429])
async def test_rotation_and_retry_after(status: int) -> None:
    provider = GroqProvider(KEYS, GROQ_DEFAULT_MODEL)
    clock = [100.0]
    with patch("app.providers.monotonic", side_effect=lambda: clock[0]), patch(
        "app.providers.httpx.AsyncClient"
    ) as client:
        post = client.return_value.__aenter__.return_value.post
        post.side_effect = [httpx.Response(status, headers={"Retry-After": "120"}), *[completion(ANSWER)] * 3]
        result = await provider.answer_passages(REQUEST)
        clock[0] = 219
        await provider.answer_passages(REQUEST)
        clock[0] = 220
        await provider.answer_passages(REQUEST)
    assert result.claims[0].citations[0].chunk_id == REQUEST.passages[0].chunk_id
    assert result.provider == "groq"
    assert [call.kwargs["headers"]["Authorization"] for call in post.call_args_list] == [
        f"Bearer {key}" for key in (KEYS[0], KEYS[1], KEYS[1], KEYS[0])
    ]
    assert post.call_args.args == (GROQ_CHAT_URL,)
    body = post.call_args.kwargs["json"]
    assert body["temperature"] == 0
    assert body["response_format"] == {"type": "json_object"}
    prompt = body["messages"][0]["content"]
    assert f"{DATA_OPEN}\n{REQUEST.question}\n{DATA_CLOSE}" in prompt
    assert f"{DATA_OPEN}\n[" in prompt


def test_exhaustion_returns_503_without_secrets(monkeypatch, caplog) -> None:
    provider = GroqProvider(KEYS, GROQ_DEFAULT_MODEL)
    monkeypatch.setitem(app.dependency_overrides, get_llm_provider, lambda: provider)
    with patch("app.providers.httpx.AsyncClient") as client:
        post = client.return_value.__aenter__.return_value.post
        post.side_effect = [httpx.Response(429, text=key) for key in KEYS]
        response = TestClient(app).post("/ask-documents", json=REQUEST.model_dump(mode="json"))
    assert response.status_code == 503
    assert response.json()["code"] == "AI_QUOTA_REACHED"
    assert post.await_count == 2
    assert all(key not in response.text + caplog.text for key in KEYS)


@pytest.mark.asyncio
async def test_schema_and_secret_echo_are_rejected() -> None:
    provider = GroqProvider(KEYS, GROQ_DEFAULT_MODEL)
    with patch("app.providers.httpx.AsyncClient") as client:
        client.return_value.__aenter__.return_value.post.side_effect = [
            completion({"claims": [{"text": "Uncited", "citations": "invalid"}]}),
            completion({"claims": [KEYS[0]]}),
            httpx.Response(403, text=KEYS[1]),
        ]
        with pytest.raises(ValidationError):
            await provider.answer_passages(REQUEST)
        with pytest.raises(ValueError, match="invalid JSON object") as invalid:
            await provider.answer_passages(REQUEST)
        with pytest.raises(httpx.HTTPStatusError) as failed:
            await provider.answer_passages(REQUEST)
    assert all(key not in str(invalid.value) + str(failed.value) for key in KEYS)
    assert "authorization" not in failed.value.request.headers
    assert failed.value.response.text == ""


@pytest.mark.asyncio
async def test_configured_chain_order() -> None:
    provider = get_provider(AiWorkerSettings(
        ai_provider="cloudflare", ai_fallback_provider="groq, gemini",
    ))
    seen = []

    def answer(name: str):
        async def run(_request):
            seen.append(name)
            if name != "gemini":
                raise httpx.ReadTimeout("retryable")
            return ANSWER
        return AsyncMock(side_effect=run)

    with patch("app.providers.CloudflareWorkersAIProvider.answer_passages", answer("cloudflare")), patch(
        "app.providers.GroqProvider.answer_passages", answer("groq")
    ), patch("app.providers.GeminiCloudProvider.answer_passages", answer("gemini")):
        assert await provider.answer_passages(REQUEST) == ANSWER
    assert seen == ["cloudflare", "groq", "gemini"]
    assert provider.answered_by == "gemini"


def test_unknown_fallback_fails_settings_validation() -> None:
    with pytest.raises(ValidationError, match="Unsupported AI_FALLBACK_PROVIDER name: typo"):
        AiWorkerSettings(ai_provider="cloudflare", ai_fallback_provider="groq,typo")
