"""Unit tests for zero-hallucination grounded synthesis (/ask-grounded)."""

from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient

from app.main import app, get_llm_provider
from app.providers import CloudflareWorkersAIProvider, GeminiCloudProvider

SAMPLE_NOTICES = [
    {
        "external_ref": "WB-EG-001",
        "portal": "WORLD_BANK",
        "title": "Nile Delta Water Treatment Plant Expansion",
        "buyer_name": "Holding Company for Water and Wastewater",
        "country": "EG",
        "published_on": "2026-11-28",
        "deadline": "2027-01-15",
        "official_url": "https://projects.worldbank.org/en/projects-operations/procurement-detail/WB-EG-001",
    }
]


def _mock_cf(answer_text: str) -> MagicMock:
    resp = MagicMock()
    resp.raise_for_status = MagicMock()
    resp.json.return_value = {"result": {"response": {"answer": answer_text}}}
    return resp


def test_grounded_ask_accepts_valid_citations() -> None:
    provider = CloudflareWorkersAIProvider("acc", "tok", "@cf/meta/llama-3.1-8b-instruct")
    app.dependency_overrides[get_llm_provider] = lambda: provider
    try:
        with patch(
            "httpx.AsyncClient.post",
            new=AsyncMock(return_value=_mock_cf("Egypt has an open water tender [WB-EG-001] closing 2027-01-15.")),
        ):
            res = TestClient(app).post(
                "/ask-grounded",
                json={"question": "Which water tenders are open in Egypt?", "notices": SAMPLE_NOTICES},
            )
        assert res.status_code == 200
        body = res.json()
        assert body["grounding_status"] == "VERIFIED_ZERO_HALLUCINATION"
        assert body["cited_refs"] == ["WB-EG-001"]
        assert body["rejected_ungrounded_refs"] == []
    finally:
        app.dependency_overrides.clear()


def test_grounded_ask_blocks_fabricated_citations_with_deterministic_fallback() -> None:
    provider = CloudflareWorkersAIProvider("acc", "tok", "@cf/meta/llama-3.1-8b-instruct")
    app.dependency_overrides[get_llm_provider] = lambda: provider
    try:
        with patch(
            "httpx.AsyncClient.post",
            new=AsyncMock(return_value=_mock_cf("See [WB-EG-001] and [FAKE-999] for details.")),
        ):
            res = TestClient(app).post(
                "/ask-grounded",
                json={"question": "Which water tenders are open in Egypt?", "notices": SAMPLE_NOTICES},
            )
        assert res.status_code == 200
        body = res.json()
        assert body["grounding_status"] == "DETERMINISTIC_FALLBACK"
        assert body["rejected_ungrounded_refs"] == ["FAKE-999"]
        assert "FAKE-999" not in body["answer"]
        assert "[WB-EG-001]" in body["answer"]
    finally:
        app.dependency_overrides.clear()


def test_grounded_ask_empty_notices_short_circuits_without_llm() -> None:
    res = TestClient(app).post(
        "/ask-grounded",
        json={"question": "Which moonbase tenders are open?", "notices": []},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["grounding_status"] == "NO_MATCHING_NOTICES"
    assert body["cited_refs"] == []


def test_gemini_grounded_ask_uses_gemini_json_call() -> None:
    app.dependency_overrides[get_llm_provider] = lambda: GeminiCloudProvider("key", "gemini-test")
    resp = MagicMock()
    resp.raise_for_status = MagicMock()
    resp.json.return_value = {
        "candidates": [{"content": {"parts": [{"text": '{"answer": "Open: [WB-EG-001]."}'}]}}]
    }
    post = AsyncMock(return_value=resp)
    try:
        with patch("httpx.AsyncClient.post", new=post):
            res = TestClient(app).post(
                "/ask-grounded",
                json={"question": "Which water tenders are open in Egypt?", "notices": SAMPLE_NOTICES},
            )
        assert res.status_code == 200
        assert res.json()["answer"] == "Open: [WB-EG-001]."
        assert "generativelanguage.googleapis.com" in post.call_args.args[0]
    finally:
        app.dependency_overrides.clear()
