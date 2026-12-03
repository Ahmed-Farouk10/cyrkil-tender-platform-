"""/extract/items and the HS evidence fields, with the offline fixture provider."""

from uuid import uuid4

from fastapi.testclient import TestClient

from app.guardrails import verify_item
from app.main import app, get_llm_provider
from app.providers import OfflineFixtureProvider, _parse_items
from app.schemas import ExtractItemsRequest

client = TestClient(app)
app.dependency_overrides[get_llm_provider] = OfflineFixtureProvider

DOC = (
    "Technical annex\n"
    "Item 1: Submersible sewage pump | 12 units | spec: 75 kW motor | certificate: ISO 9001:2015\n"
    "Item 2: Control cabinet\n"
    "General conditions apply."
)


def test_offline_fixture_reads_item_lines_and_never_verifies_itself() -> None:
    version = str(uuid4())
    body = client.post("/extract/items", json={"document_version_id": version, "source_pages": {"1": DOC}}).json()
    assert body["provider"] == "offline_fixture"
    first, second = body["items"]
    assert first["description"]["value"] == "Submersible sewage pump"
    assert (first["quantity"]["value"], first["unit"]["value"]) == ("12", "units")
    assert first["certificates"][0]["value"] == "ISO 9001:2015"
    cite = first["certificates"][0]["citation"]
    assert cite["document_version_id"] == version and cite["page"] == 1 and cite["clause_ref"] == "Item 1"
    assert cite["verbatim_quote"] in DOC
    fields = [first["description"], first["quantity"], first["unit"], *first["specifications"], *first["certificates"]]
    assert {f["verification_status"] for f in fields} == {"NEEDS_REVIEW"}
    assert second["quantity"] is None and second["certificates"] == []


def test_a_document_without_item_lines_yields_no_items() -> None:
    body = client.post(
        "/extract/items", json={"document_version_id": str(uuid4()), "source_pages": {"1": "Nothing to supply here."}}
    ).json()
    assert body["items"] == []


def test_guardrail_requires_a_quote_that_contains_the_value() -> None:
    request = ExtractItemsRequest(document_version_id=uuid4(), source_pages={1: "Supply 12 pumps with CE marking."})
    quoted = {"page": 1, "clause_ref": "1", "verbatim_quote": "Supply 12 pumps with CE marking.", "confidence": 0.99}
    raw = {
        "items": [
            {
                "description": {"value": "pumps", **quoted},
                "quantity": {"value": "12", **quoted},
                "unit": {"value": "units"},
                "specifications": [{"value": "pumps", **{**quoted, "verbatim_quote": "not in the document pumps"}}],
                "certificates": [{"value": "ISO 14001", **quoted}],
            }
        ]
    }
    item = verify_item(_parse_items(raw, request)[0], request.document_version_id, request.source_pages)
    assert item.description.verification_status == "VERIFIED"
    assert item.quantity.verification_status == "VERIFIED"
    for field in (item.unit, item.specifications[0], item.certificates[0]):
        assert field.verification_status == "NEEDS_REVIEW" and field.citation is None


def test_hs_match_reports_only_quoted_phrases_and_computes_what_is_missing() -> None:
    body = client.post(
        "/extract/hs-match",
        json={
            "document_version_id": str(uuid4()),
            "page_number": 1,
            "clause_ref": "Item 1",
            "verbatim_quote": "Submersible sewage pump",
            "requirements": ["ISO 9001:2015", "75 kW motor"],
            "candidate_product": "Pump with 75 kW motor, ISO 9001 certified",
        },
    ).json()
    assert body["matched_because"] == ["pump"]
    # "ISO 9001" is a similar name, not the required certificate.
    assert body["missing_for_compliance"] == ["ISO 9001:2015"]
    assert body["verification_status"] == "NEEDS_REVIEW"
