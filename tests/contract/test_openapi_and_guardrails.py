"""Phase B contract tests: core-api OpenAPI stability, 409 gate schema, BFF diff envelope, ai-worker guardrails.

Regenerate the OpenAPI snapshot after an intentional API change:
    UPDATE_OPENAPI_SNAPSHOT=1 uv run --project services/core-api --extra dev python -m pytest tests/contract
"""

import json
import os
from pathlib import Path
from uuid import uuid4

import httpx
import pytest

from app.seed.trial_seed import TENDER_SEED_ID, USER_CLAIRE_ID, USER_JEANLUC_ID
from conftest import ADDENDUM_V2_PAYLOAD, AI_WORKER_URL, CORE_API_URL, WEB_AUTH, WEB_URL, core_headers

SNAPSHOT = Path(__file__).with_name("openapi_snapshot.json")
AI_DISCLOSURE = "AI SYSTEM — NOT A HUMAN"


def _contract_view(spec: dict) -> dict:
    """The parts of OpenAPI that clients depend on: operations, status codes, schema fields."""
    paths = {
        path: {
            method: sorted(op.get("responses", {}))
            for method, op in sorted(ops.items())
        }
        for path, ops in sorted(spec["paths"].items())
    }
    schemas = {
        name: {"required": sorted(s.get("required", [])), "properties": sorted(s.get("properties", {}))}
        for name, s in sorted(spec.get("components", {}).get("schemas", {}).items())
    }
    return {"paths": paths, "schemas": schemas}


def test_core_api_openapi_matches_snapshot() -> None:
    spec = httpx.get(f"{CORE_API_URL}/openapi.json", headers=core_headers(USER_CLAIRE_ID), timeout=10).json()
    view = _contract_view(spec)
    if os.environ.get("UPDATE_OPENAPI_SNAPSHOT") == "1":
        SNAPSHOT.write_text(json.dumps(view, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    assert view == json.loads(SNAPSHOT.read_text(encoding="utf-8")), "core-api OpenAPI drifted; see module docstring"


def test_export_409_stale_version_error_schema() -> None:
    # On the v1 baseline FINANCIAL_OFFER / ADMINISTRATIVE_FILE are not approved, so the hard gate holds.
    resp = httpx.post(
        f"{CORE_API_URL}/api/v1/tenders/{TENDER_SEED_ID}/bids/export",
        headers=core_headers(USER_JEANLUC_ID, f"contract-409-{uuid4()}"),
        json={"draft_preview": False},
        timeout=10,
    )
    assert resp.status_code == 409, resp.text
    detail = resp.json()["detail"]
    assert set(detail) == {
        "code", "current_tender_version", "blocking_sections", "missing_documents", "non_compliant_suppliers",
    }
    assert detail["code"] == "STALE_VERSION_APPROVAL_BLOCKED"
    assert isinstance(detail["current_tender_version"], int)
    assert isinstance(detail["blocking_sections"], list) and detail["blocking_sections"]
    assert isinstance(detail["missing_documents"], list)
    assert isinstance(detail["non_compliant_suppliers"], list)


def test_bff_diff_envelope_before_and_after_addendum() -> None:
    bff_diff = f"{WEB_URL}/api/bff/tenders/{TENDER_SEED_ID}/diff"
    before = httpx.get(bff_diff, auth=WEB_AUTH, timeout=15)
    assert before.status_code == 200, before.text
    assert before.json() == {"has_addendum": False, "diff": None}

    ingest = httpx.post(
        f"{CORE_API_URL}/api/v1/tenders/{TENDER_SEED_ID}/addenda/ingest",
        headers=core_headers(USER_CLAIRE_ID, f"contract-cor1-{uuid4()}"),
        json=ADDENDUM_V2_PAYLOAD,
        timeout=30,
    )
    assert ingest.status_code == 200, ingest.text

    after = httpx.get(bff_diff, auth=WEB_AUTH, timeout=15)
    assert after.status_code == 200, after.text
    body = after.json()
    assert set(body) == {"has_addendum", "diff"} and body["has_addendum"] is True
    assert isinstance(body["diff"], dict) and body["diff"]

    unknown = httpx.get(f"{WEB_URL}/api/bff/tenders/{uuid4()}/diff", auth=WEB_AUTH, timeout=15)
    assert unknown.status_code == 404  # only a known tender without addendum maps to has_addendum=false


PAGE_1 = "Lot 1: Supply of horizontal centrifugal pumps for potable water conforming to ISO 5199 and EN 1092-1."


def test_ai_worker_clause_extraction_carries_full_citation() -> None:
    doc_id = str(uuid4())
    resp = httpx.post(
        f"{AI_WORKER_URL}/extract/clauses",
        json={"document_version_id": doc_id, "source_pages": {"1": PAGE_1}},
        timeout=30,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["ai_disclosure"] == AI_DISCLOSURE and body["clauses"]
    for clause in body["clauses"]:
        assert clause["document_version_id"] == doc_id
        assert clause["page_number"] >= 1 and clause["clause_ref"].strip() and clause["verbatim_quote"].strip()
        assert clause["verification_status"] in {"VERIFIED", "NEEDS_REVIEW"}
        assert clause["ai_disclosure"] == AI_DISCLOSURE
        if clause["verification_status"] == "VERIFIED":
            assert clause["verbatim_quote"].lower() in PAGE_1.lower()


def test_ai_worker_coerces_ungrounded_hs_match_to_needs_review() -> None:
    resp = httpx.post(
        f"{AI_WORKER_URL}/extract/hs-match",
        json={
            "document_version_id": str(uuid4()),
            "page_number": 1,
            "clause_ref": "Section 3.1",
            "verbatim_quote": "titanium impellers rated for seawater",
            "source_text": PAGE_1,
        },
        timeout=30,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["verification_status"] == "NEEDS_REVIEW"
    assert "not found in source_text" in body["guardrail_reason"]
    assert body["ai_disclosure"] == AI_DISCLOSURE


@pytest.mark.parametrize(
    "payload",
    [
        {"document_version_id": "00000000-0000-4000-8000-000000000000", "page_number": 1, "clause_ref": "3.1"},
        {"document_version_id": "00000000-0000-4000-8000-000000000000", "page_number": 1, "clause_ref": "3.1", "verbatim_quote": "   "},
        {"document_version_id": "00000000-0000-4000-8000-000000000000", "page_number": 0, "clause_ref": "3.1", "verbatim_quote": "pumps"},
    ],
    ids=["missing-quote", "blank-quote", "page-zero"],
)
def test_ai_worker_rejects_uncited_requests(payload: dict) -> None:
    resp = httpx.post(f"{AI_WORKER_URL}/extract/hs-match", json=payload, timeout=30)
    assert resp.status_code == 422, resp.text
