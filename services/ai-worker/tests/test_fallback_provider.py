"""FallbackProvider: the second provider answers only when the first fails in a retryable way."""

import asyncio

import httpx
import pytest

from app.config import AiWorkerSettings
from app.providers import FallbackProvider, OfflineFixtureProvider, get_provider


class _Answers(OfflineFixtureProvider):
    def __init__(self, answer: str, error: Exception | None = None) -> None:
        self.answer = answer
        self.error = error
        self.calls = 0

    async def extract_items(self, request: object) -> str:  # type: ignore[override]
        self.calls += 1
        if self.error is not None:
            raise self.error
        return self.answer


def _status(code: int) -> httpx.HTTPStatusError:
    request = httpx.Request("POST", "https://provider.example/run")
    return httpx.HTTPStatusError("failed", request=request, response=httpx.Response(code, request=request))


def _ask(primary: _Answers, fallback: _Answers) -> str:
    return asyncio.run(FallbackProvider(primary, fallback).extract_items(None))  # type: ignore[arg-type]


@pytest.mark.parametrize(
    "error",
    [
        httpx.ReadTimeout("slow"),
        httpx.ConnectError("no route"),
        _status(429),
        _status(503),
        ValueError("model returned no JSON"),
    ],
)
def test_retryable_failures_fall_back(error: Exception) -> None:
    primary, fallback = _Answers("primary", error), _Answers("fallback")
    assert _ask(primary, fallback) == "fallback"
    assert fallback.calls == 1


@pytest.mark.parametrize("code", [400, 401, 403])
def test_auth_and_request_errors_are_raised_not_hidden(code: int) -> None:
    primary, fallback = _Answers("primary", _status(code)), _Answers("fallback")
    with pytest.raises(httpx.HTTPStatusError):
        _ask(primary, fallback)
    assert fallback.calls == 0


def test_a_successful_primary_never_calls_the_fallback() -> None:
    primary, fallback = _Answers("primary"), _Answers("fallback")
    assert _ask(primary, fallback) == "primary"
    assert fallback.calls == 0


def test_when_both_fail_the_fallback_error_is_raised() -> None:
    primary = _Answers("primary", httpx.ReadTimeout("slow"))
    fallback = _Answers("fallback", _status(500))
    with pytest.raises(httpx.HTTPStatusError):
        _ask(primary, fallback)


def test_no_fallback_configured_returns_the_primary_alone() -> None:
    provider = get_provider(AiWorkerSettings(ai_provider="offline_fixture", ai_fallback_provider=""))
    assert not isinstance(provider, FallbackProvider)


def test_a_configured_fallback_wraps_the_primary() -> None:
    provider = get_provider(AiWorkerSettings(ai_provider="offline_fixture", ai_fallback_provider="ollama"))
    assert isinstance(provider, FallbackProvider)


def test_a_fallback_equal_to_the_primary_is_refused() -> None:
    with pytest.raises(ValueError):
        get_provider(AiWorkerSettings(ai_provider="offline_fixture", ai_fallback_provider="offline_fixture"))

def test_answered_by_names_the_provider_that_answered() -> None:
    primary, fallback = _Answers("primary", httpx.ReadTimeout("slow")), _Answers("fallback")
    primary.name, fallback.name = "cloudflare", "gemini"
    provider = FallbackProvider(primary, fallback)

    async def ask() -> str:  # read within the request, as the routes do
        await provider.extract_items(None)  # type: ignore[arg-type]
        return provider.answered_by

    assert asyncio.run(ask()) == "gemini"

    primary.error = None
    asyncio.run(provider.extract_items(None))  # type: ignore[arg-type]
    assert provider.answered_by == "cloudflare"


def test_concurrent_requests_each_see_their_own_answering_provider() -> None:
    class _Slow(_Answers):
        async def extract_items(self, request: object) -> str:  # type: ignore[override]
            await asyncio.sleep(0.01 if request == "late" else 0)
            if request == "fail":
                raise httpx.ReadTimeout("slow")
            return self.answer

    provider = FallbackProvider(_Slow("primary"), _Answers("fallback"))
    provider._primary.name = "primary"  # type: ignore[attr-defined]
    provider._fallback.name = "fallback"  # type: ignore[attr-defined]

    async def ask(request: str) -> str:
        await provider.extract_items(request)  # type: ignore[arg-type]
        await asyncio.sleep(0.02)  # let the other request finish first
        return provider.answered_by

    async def both() -> list[str]:
        return list(await asyncio.gather(ask("fail"), ask("late")))

    assert asyncio.run(both()) == ["fallback", "primary"]


def test_embeddings_come_from_cloudflare_whichever_provider_answers() -> None:
    class _Embeds(_Answers):
        async def embed(self, texts: list[str]) -> list[list[float]]:  # type: ignore[override]
            return [[float(len(self.name))]] * len(texts)

    gemini, cloudflare = _Embeds("g"), _Embeds("c")
    gemini.name, cloudflare.name = "gemini", "cloudflare"
    assert asyncio.run(FallbackProvider(gemini, cloudflare).embed(["x"])) == [[10.0]]
    assert asyncio.run(FallbackProvider(cloudflare, gemini).embed(["x"])) == [[10.0]]
