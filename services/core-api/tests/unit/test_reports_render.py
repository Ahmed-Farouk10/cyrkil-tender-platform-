"""Executive brief renders: the PDF compiles and carries every citation, watermark and accent; bad citations are refused."""

import json
from io import BytesIO
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.main import create_app
from app.modules.reports.render import render_pdf, render_typst
from app.modules.reports.rules import brief_sha256
from app.modules.reports.schemas import BriefDocument
from app.modules.reports.service import BriefReportService

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "reports"
SERVICE = BriefReportService()


def _raw(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def _doc(name: str = "brief_draft_en.json") -> BriefDocument:
    return BriefDocument.model_validate_json(_raw(name))


def _text(pdf: bytes) -> str:
    return " ".join("\n".join(page.extract_text() for page in PdfReader(BytesIO(pdf)).pages).split())


def test_draft_brief_compiles_to_a_small_pdf_with_every_reference_label_and_the_watermark() -> None:
    doc = _doc()
    pdf = render_pdf(doc)
    assert pdf.startswith(b"%PDF")
    assert len(pdf) < 500_000
    text = _text(pdf)
    for reference in doc.references:
        assert " ".join(reference.label.split()) in text
    assert "DRAFT" in text and "HUMAN APPROVAL REQUIRED" in text
    assert "Rules, no AI model" in text
    assert brief_sha256(doc) in text
    assert "1 / 2" in text and "2 / 2" in text


def test_approved_french_brief_has_no_watermark_and_keeps_accents() -> None:
    text = _text(render_pdf(_doc("brief_approved_fr.json")))
    assert "BROUILLON" not in text and "VALIDATION HUMAINE" not in text
    for accented in ("Note de synthèse", "détient", "Autorité acheteuse", "Conformité et écarts", "Approuvé par"):
        assert accented in text
    assert "Non enregistré" in text  # the weaknesses list is empty in the fixture
    assert "Relecteur de test" in text


def test_a_brief_with_no_data_shows_missing_values_as_not_recorded() -> None:
    doc = _doc()
    doc.charts = []
    doc.compliance = []
    doc.references = []
    for group in (doc.swot.strengths, doc.swot.weaknesses, doc.swot.opportunities, doc.swot.threats):
        group.clear()
    doc.cover.closing_time_published = False
    text = _text(render_pdf(doc))
    assert "Closing time not published" in text
    assert "Not recorded" in text
    assert "Landed cost" not in text


def test_typst_escaping_survives_the_compiler_unchanged() -> None:
    tricky = "Pump #1 costs $5, *bold* _it_ @ref <tag> [x] `code` \"quoted\" a/b - ~ = + 'apos' \\ back"
    doc = _doc()
    doc.cover.title = tricky
    assert " ".join(tricky.split()) in _text(render_pdf(doc))


def test_the_source_has_no_imports_and_fetches_nothing() -> None:
    source = render_typst(_doc())
    assert "#import" not in source
    assert "#include" not in source


def test_an_unknown_citation_is_refused_with_a_code_and_the_reference_id() -> None:
    doc = _doc()
    doc.swot.threats[0].ref = "ghost-1"
    with pytest.raises(HTTPException) as refused:
        SERVICE.pdf(doc)
    assert refused.value.status_code == 422
    assert refused.value.detail == {"code": "UNKNOWN_REFERENCE", "refs": ["ghost-1"]}
    with pytest.raises(HTTPException) as refused_source:
        SERVICE.source(doc)
    assert refused_source.value.detail == {"code": "UNKNOWN_REFERENCE", "refs": ["ghost-1"]}


def test_a_duplicated_reference_is_refused_with_a_code() -> None:
    doc = _doc()
    doc.references.append(doc.references[0].model_copy())
    with pytest.raises(HTTPException) as refused:
        SERVICE.pdf(doc)
    assert refused.value.detail == {"code": "DUPLICATE_REFERENCE", "refs": ["doc-1"]}


def test_the_endpoints_return_pdf_source_and_refuse_bad_input() -> None:
    client = TestClient(create_app())
    headers = {"Content-Type": "application/json"}

    pdf = client.post("/api/v1/reports/brief.pdf", content=_raw("brief_draft_en.json"), headers=headers)
    assert pdf.status_code == 200
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.content.startswith(b"%PDF")

    source = client.post("/api/v1/reports/brief.typ", content=_raw("brief_approved_fr.json"), headers=headers)
    assert source.status_code == 200
    assert source.headers["content-type"] == "text/plain; charset=utf-8"
    assert "#set document" in source.text

    bad = json.loads(_raw("brief_draft_en.json"))
    bad["swot"]["weaknesses"][0]["ref"] = "nope"
    refused = client.post("/api/v1/reports/brief.pdf", json=bad)
    assert refused.status_code == 422
    assert refused.json()["detail"] == {"code": "UNKNOWN_REFERENCE", "refs": ["nope"]}

    unknown_field = json.loads(_raw("brief_draft_en.json"))
    unknown_field["surprise"] = True
    assert client.post("/api/v1/reports/brief.typ", json=unknown_field).status_code == 422
