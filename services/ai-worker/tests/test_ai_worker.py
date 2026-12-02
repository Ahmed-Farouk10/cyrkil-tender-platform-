"""Contract tests for the CYRKIL Isolated AI Sidecar Worker."""

from uuid import uuid4

from fastapi.testclient import TestClient

from app.guardrails import verify_clause_citation, verify_hs_match_citation
from app.main import app, get_llm_provider
from app.providers import OfflineFixtureProvider
from app.schemas import (
    AI_DISCLOSURE_TEXT,
    ExtractClausesRequest,
    ExtractedClause,
    HsMatchRequest,
    HsMatchResponse,
)

client = TestClient(app)


def test_healthz_returns_200_offline_fixture() -> None:
    response = client.get("/healthz")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "provider": "offline_fixture"}


def test_extract_clauses_grounds_valid_ted_quotes() -> None:
    doc_id = str(uuid4())
    payload = {
        "document_version_id": doc_id,
        "source_pages": {
            "1": (
                "Lot 1: Supply of horizontal centrifugal pumps for potable water "
                "conforming to ISO 5199 and EN 1092-1. Delivery within 60 days."
            )
        },
    }
    response = client.post("/extract/clauses", json=payload)
    assert response.status_code == 200
    body = response.json()
    assert body["document_version_id"] == doc_id
    assert body["provider"] == "offline_fixture"
    assert body["ai_disclosure"] == AI_DISCLOSURE_TEXT
    assert len(body["clauses"]) == 1

    clause = body["clauses"][0]
    assert clause["verification_status"] == "VERIFIED"
    assert clause["guardrail_reason"] is None
    assert clause["ai_disclosure"] == AI_DISCLOSURE_TEXT
    assert clause["confidence"] >= 0.80


def test_extract_clauses_coerces_ungrounded_quote_and_low_confidence() -> None:
    doc_id = uuid4()

    class _HallucinatingProvider(OfflineFixtureProvider):
        async def extract_clauses(self, request: ExtractClausesRequest) -> list[ExtractedClause]:
            return [
                ExtractedClause(
                    document_version_id=request.document_version_id,
                    page_number=1,
                    clause_ref="Section 1.1",
                    category="TECHNICAL",
                    requirement_text="Must supply titanium valves.",
                    verbatim_quote="This quote does not exist anywhere in the tender",
                    confidence=0.95,
                    verification_status="VERIFIED",
                ),
                ExtractedClause(
                    document_version_id=request.document_version_id,
                    page_number=1,
                    clause_ref="Section 1.2",
                    category="TECHNICAL",
                    requirement_text="ISO 5199 compliance required.",
                    verbatim_quote="conforming to ISO 5199",
                    confidence=0.72,
                    verification_status="VERIFIED",
                ),
            ]

    app.dependency_overrides[get_llm_provider] = lambda: _HallucinatingProvider()
    try:
        response = client.post(
            "/extract/clauses",
            json={
                "document_version_id": str(doc_id),
                "source_pages": {
                    "1": "Lot 1: Supply of centrifugal pumps conforming to ISO 5199."
                },
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    clauses = response.json()["clauses"]
    assert len(clauses) == 2

    assert clauses[0]["verification_status"] == "NEEDS_REVIEW"
    assert "not found on page 1" in clauses[0]["guardrail_reason"]

    assert clauses[1]["verification_status"] == "NEEDS_REVIEW"
    assert "below threshold 0.80" in clauses[1]["guardrail_reason"]


def test_verify_clause_citation_normalizes_whitespace() -> None:
    doc_id = uuid4()
    clause = ExtractedClause(
        document_version_id=doc_id,
        page_number=2,
        clause_ref="Art. 4.2",
        category="FINANCIAL",
        requirement_text="Performance bond of 10%",
        verbatim_quote="Performance   bond\n  of 10%",
        confidence=0.85,
        verification_status="NEEDS_REVIEW",
    )
    verified = verify_clause_citation(
        clause,
        {2: "The contractor shall provide a Performance bond of 10% upon award."},
    )
    assert verified.verification_status == "VERIFIED"
    assert verified.guardrail_reason is None


def test_rejects_uncited_payloads_with_422() -> None:
    doc_id = str(uuid4())

    # Empty source_pages
    r1 = client.post(
        "/extract/clauses",
        json={"document_version_id": doc_id, "source_pages": {}},
    )
    assert r1.status_code == 422

    # Uncited hs-match (blank verbatim_quote and page_number=0)
    r2 = client.post(
        "/extract/hs-match",
        json={
            "document_version_id": doc_id,
            "page_number": 0,
            "clause_ref": "",
            "verbatim_quote": "   ",
        },
    )
    assert r2.status_code == 422


def test_hs_match_returns_pump_codes_and_disclosure() -> None:
    doc_id = str(uuid4())
    response = client.post(
        "/extract/hs-match",
        json={
            "document_version_id": doc_id,
            "page_number": 1,
            "clause_ref": "Section 3.1",
            "verbatim_quote": "horizontal centrifugal pumps for potable water",
            "source_text": "Section 3.1: Supply of horizontal centrifugal pumps for potable water.",
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["proposed_hs_code"] == "8413.70"
    assert body["proposed_cpv_code"] == "42122220-8"
    assert body["confidence"] == 0.0
    assert body["rationale"] == "Offline demo fixture, not a model inference."
    assert body["verification_status"] == "NEEDS_REVIEW"
    assert "offline_fixture: deterministic demo fixture, not a model inference" in body["guardrail_reason"]
    assert body["ai_disclosure"] == AI_DISCLOSURE_TEXT


def test_hs_match_returns_none_codes_for_non_pump_offline_fixture() -> None:
    doc_id = str(uuid4())
    response = client.post(
        "/extract/hs-match",
        json={
            "document_version_id": doc_id,
            "page_number": 1,
            "clause_ref": "Section 4.2",
            "verbatim_quote": "solar photovoltaic inverters 100 kW",
            "source_text": "Section 4.2: Supply of solar photovoltaic inverters 100 kW.",
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["proposed_hs_code"] is None
    assert body["proposed_cpv_code"] is None
    assert body["confidence"] == 0.0
    assert body["rationale"] == "Offline demo fixture, not a model inference."
    assert body["verification_status"] == "NEEDS_REVIEW"
    assert "offline_fixture: deterministic demo fixture, not a model inference" in body["guardrail_reason"]
    assert body["ai_disclosure"] == AI_DISCLOSURE_TEXT


def test_verify_hs_match_citation_coerces_ungrounded_and_low_conf() -> None:
    match = HsMatchResponse(
        document_version_id=uuid4(),
        page_number=1,
        clause_ref="Section 3.1",
        verbatim_quote="ungrounded quote",
        proposed_hs_code="8413.70",
        proposed_cpv_code="42122220-8",
        rationale="Pump classification",
        confidence=0.75,
        verification_status="VERIFIED",
    )
    checked = verify_hs_match_citation(match, source_text="Different tender text")
    assert checked.verification_status == "NEEDS_REVIEW"
    assert "not found in source_text" in (checked.guardrail_reason or "")
    assert "below threshold 0.80" in (checked.guardrail_reason or "")


def test_translate_handles_en_fr_ar_and_preserves_refs() -> None:
    source_text = "Pursuant to Clause 4.1, delivery must occur within 60 days."
    for target_lang in ("EN", "FR", "AR"):
        response = client.post(
            "/translate",
            json={
                "text": source_text,
                "source_lang": "EN",
                "target_lang": target_lang,
                "clause_refs": ["Clause 4.1"],
            },
        )
        assert response.status_code == 200
        body = response.json()
        assert body["source_lang"] == "EN"
        assert body["target_lang"] == target_lang
        assert "Clause 4.1" in body["preserved_clause_refs"]
        assert body["translation_status"] == "NOT_TRANSLATED_OFFLINE_FIXTURE"
        assert body["translated_text"] == source_text
        assert body["ai_disclosure"] == AI_DISCLOSURE_TEXT

    invalid = client.post(
        "/translate",
        json={
            "text": "Hello",
            "source_lang": "EN",
            "target_lang": "DE",
        },
    )
    assert invalid.status_code == 422


def test_guardrail_rejection_counter_exposed_on_metrics() -> None:
    from prometheus_client import REGISTRY

    sample = "cyrkil_ai_guardrail_rejections_total"
    before = REGISTRY.get_sample_value(sample, {"kind": "hs_match"}) or 0.0
    match = HsMatchResponse(
        document_version_id=uuid4(),
        page_number=1,
        clause_ref="Section 3.1",
        verbatim_quote="ungrounded quote",
        proposed_hs_code="8413.70",
        proposed_cpv_code="42122220-8",
        rationale="Pump classification",
        confidence=0.95,
        verification_status="VERIFIED",
    )
    verify_hs_match_citation(match, source_text="Different tender text")
    assert REGISTRY.get_sample_value(sample, {"kind": "hs_match"}) == before + 1
    body = client.get("/metrics").text
    assert 'cyrkil_ai_guardrail_rejections_total{kind="hs_match"}' in body
