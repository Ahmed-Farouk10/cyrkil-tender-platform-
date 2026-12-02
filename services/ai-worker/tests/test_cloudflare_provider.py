"""Unit tests for CloudflareWorkersAIProvider and citation guardrails."""

from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app, get_llm_provider
from app.providers import CloudflareWorkersAIProvider


def _mock_cf_response(payload: dict) -> MagicMock:
    resp = MagicMock()
    resp.raise_for_status = MagicMock()
    resp.json.return_value = payload
    return resp


def test_cloudflare_extract_clauses_guardrail_verified_and_needs_review() -> None:
    provider = CloudflareWorkersAIProvider(
        account_id="acc-123",
        api_token="tok-123",
        model="@cf/meta/llama-3.1-8b-instruct",
    )
    app.dependency_overrides[get_llm_provider] = lambda: provider

    mock_payload = {
        "result": {
            "response": {
                "clauses": [
                    {
                        "page_number": 1,
                        "clause_ref": "Clause 2.4",
                        "category": "CERTIFICATION",
                        "requirement_text": "Motors must meet IEC 60034-30-1 IE4.",
                        "verbatim_quote": "75 kW motors shall conform to IEC 60034-30-1 IE4",
                        "confidence": 0.93,
                    },
                    {
                        "page_number": 1,
                        "clause_ref": "Clause 9.9",
                        "category": "TECHNICAL",
                        "requirement_text": "Hallucinated requirement.",
                        "verbatim_quote": "titanium nuclear-grade impellers",
                        "confidence": 0.91,
                    },
                ]
            }
        }
    }

    try:
        with patch(
            "httpx.AsyncClient.post",
            new=AsyncMock(return_value=_mock_cf_response(mock_payload)),
        ):
            client = TestClient(app)
            res = client.post(
                "/extract/clauses",
                json={
                    "document_version_id": str(uuid4()),
                    "source_pages": {
                        "1": "All 75 kW motors shall conform to IEC 60034-30-1 IE4 efficiency."
                    },
                },
            )
        assert res.status_code == 200
        body = res.json()
        assert body["provider"] == "cloudflare"
        assert body["clauses"][0]["verification_status"] == "VERIFIED"
        assert body["clauses"][1]["verification_status"] == "NEEDS_REVIEW"
        assert "not found on page 1" in body["clauses"][1]["guardrail_reason"]
    finally:
        app.dependency_overrides.clear()


def test_cloudflare_hs_match_and_translate_with_cache() -> None:
    provider = CloudflareWorkersAIProvider(
        account_id="acc-123",
        api_token="tok-123",
        model="@cf/meta/llama-3.1-8b-instruct",
    )
    app.dependency_overrides[get_llm_provider] = lambda: provider

    hs_payload = {
        "result": {
            "choices": [
                {
                    "message": {
                        "content": '{"proposed_hs_code": "8413.70", "proposed_cpv_code": "42122220-8", "rationale": "Submersible sewage pumps", "confidence": 0.95}'
                    }
                }
            ]
        }
    }
    tr_payload = {
        "result": {
            "response": {
                "translated_text": "يجب أن تتوافق المحركات مع Clause 2.4.",
                "preserved_clause_refs": ["Clause 2.4"],
            }
        }
    }

    try:
        mock_post = AsyncMock(side_effect=[_mock_cf_response(hs_payload), _mock_cf_response(tr_payload)])
        with patch("httpx.AsyncClient.post", new=mock_post):
            client = TestClient(app)
            hs_res = client.post(
                "/extract/hs-match",
                json={
                    "document_version_id": str(uuid4()),
                    "page_number": 1,
                    "clause_ref": "Clause 1.1",
                    "verbatim_quote": "submersible sewage pumping units",
                    "source_text": "Supply 45 submersible sewage pumping units.",
                },
            )
            assert hs_res.status_code == 200
            assert hs_res.json()["verification_status"] == "VERIFIED"

            tr_req = {
                "text": "Motors must comply with Clause 2.4.",
                "source_lang": "EN",
                "target_lang": "AR",
                "clause_refs": ["Clause 2.4"],
            }
            tr_res_1 = client.post("/translate", json=tr_req)
            tr_res_2 = client.post("/translate", json=tr_req)
            assert tr_res_1.status_code == 200
            assert "Clause 2.4" in tr_res_1.json()["preserved_clause_refs"]
            assert tr_res_2.json() == tr_res_1.json()
            assert mock_post.await_count == 2  # third call served from SHA-256 cache
    finally:
        app.dependency_overrides.clear()
