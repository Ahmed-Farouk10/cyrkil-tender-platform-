"""Bid-input extraction on the ai-worker: strict schema, the offline fixture's grounding, and fallback on bad output."""

from unittest.mock import AsyncMock
from uuid import uuid4

from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest

from app.main import app, get_llm_provider
from app.providers import FallbackProvider, GeminiCloudProvider, OfflineFixtureProvider, _parse_bid_inputs
from app.schemas import BidInputDeadline, BidInputItem, BidInputsRequest, BidInputsResponse, PassageInput

CHUNK_ID = uuid4()
TEXT = (
    "The supplier shall deliver the pumps within 90 days of award. "
    "Bidders must submit Annex 3 declaration forms. "
    "Bids close 14 days after the enquiry date."
)


def _request() -> BidInputsRequest:
    return BidInputsRequest(passages=[PassageInput(chunk_id=CHUNK_ID, page=2, clause_ref="4.2", text=TEXT)])


def test_schema_refuses_an_unknown_deadline_kind() -> None:
    with pytest.raises(ValidationError):
        BidInputDeadline(kind="PRICE_OPENING", date_text="90 days", text="x", citations=[])


def test_schema_refuses_an_empty_date_text() -> None:
    with pytest.raises(ValidationError):
        BidInputDeadline(kind="CLOSING", date_text="", text="x", citations=[])


def test_schema_refuses_empty_passages() -> None:
    with pytest.raises(ValidationError):
        BidInputsRequest(passages=[])


@pytest.mark.asyncio
async def test_offline_quotes_are_verbatim_and_one_fabricated_item_is_present() -> None:
    answer = await OfflineFixtureProvider().extract_bid_inputs(_request())
    assert answer.provider == "offline_fixture"
    assert answer.mandatory_conditions
    for item in [*answer.mandatory_conditions, *answer.evaluation_criteria, *answer.required_forms, *answer.deadlines]:
        for citation in item.citations:
            assert citation.chunk_id == CHUNK_ID
    quotes = [c.quote for item in answer.mandatory_conditions for c in item.citations]
    assert any(quote not in TEXT for quote in quotes), "the fabricated item must be there for core-api to drop"


@pytest.mark.asyncio
async def test_offline_date_text_is_a_substring_of_its_quote_and_never_a_date() -> None:
    answer = await OfflineFixtureProvider().extract_bid_inputs(_request())
    assert answer.deadlines
    for deadline in answer.deadlines:
        assert deadline.kind in {"CLOSING", "ENQUIRY", "SITE_VISIT", "OTHER"}
        assert any(deadline.date_text in citation.quote for citation in deadline.citations)


def test_endpoint_returns_the_offline_answer_with_its_provider() -> None:
    app.dependency_overrides[get_llm_provider] = lambda: OfflineFixtureProvider()
    try:
        res = TestClient(app).post(
            "/extract/bid-inputs",
            json={"passages": [{"chunk_id": str(CHUNK_ID), "page": 2, "text": TEXT}]},
        )
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["provider"] == "offline_fixture"
    assert set(body) >= {"mandatory_conditions", "evaluation_criteria", "required_forms", "deadlines"}


def test_endpoint_refuses_a_request_with_no_passages() -> None:
    app.dependency_overrides[get_llm_provider] = lambda: OfflineFixtureProvider()
    try:
        res = TestClient(app).post("/extract/bid-inputs", json={"passages": []})
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 422


def test_model_output_with_a_bad_deadline_kind_is_refused_not_repaired() -> None:
    raw = {"deadlines": [{"kind": "TENDER_OPENING", "date_text": "90 days", "text": "x", "citations": []}]}
    with pytest.raises(ValidationError):
        _parse_bid_inputs(raw, "gemini")


def test_missing_lists_default_to_empty() -> None:
    parsed = _parse_bid_inputs({}, "cloudflare")
    assert parsed.mandatory_conditions == [] and parsed.deadlines == [] and parsed.provider == "cloudflare"


@pytest.mark.asyncio
async def test_invalid_primary_output_falls_back_to_the_offline_answer() -> None:
    primary = GeminiCloudProvider(api_key="k", model="m")
    primary.extract_bid_inputs = AsyncMock(side_effect=ValueError("model returned invalid JSON"))  # type: ignore[method-assign]
    provider = FallbackProvider(primary, OfflineFixtureProvider())
    answer = await provider.extract_bid_inputs(_request())
    assert isinstance(answer, BidInputsResponse)
    assert answer.provider == "offline_fixture"
    assert provider.answered_by == "offline_fixture"
    assert isinstance(answer.mandatory_conditions[0], BidInputItem)
