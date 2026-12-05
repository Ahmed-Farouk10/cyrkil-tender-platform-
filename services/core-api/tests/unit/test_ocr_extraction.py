"""OCR of scanned PDFs and images: the words are read, the text is marked OCR, the limits hold, and items stay NEEDS_REVIEW."""

import sys
from io import BytesIO
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pypdf import PdfReader, PdfWriter

from app.modules.items import documents
from app.modules.items.documents import extract_document, text_pages
from app.modules.items.schemas import Citation, CitedField
from app.modules.items.service import ExtractedItemInput, ItemService
from tests.ocr_builder import scanned_jpeg, scanned_pdf, scanned_png
from tests.pdf_builder import blank_pdf, pdf_with_text

LINE = "Item 1: Submersible sewage pump, 12 units."


def _rejected(call) -> HTTPException:  # type: ignore[no-untyped-def]
    with pytest.raises(HTTPException) as raised:
        call()
    return raised.value


def test_a_scanned_pdf_is_read_by_ocr_and_marked_as_ocr() -> None:
    extraction = extract_document("scan.pdf", scanned_pdf([LINE]))
    assert extraction.source == "OCR"
    assert "pump" in extraction.text.lower()


@pytest.mark.parametrize("name, data", [("scan.png", scanned_png(LINE)), ("scan.jpg", scanned_jpeg(LINE)), ("scan.JPEG", scanned_jpeg(LINE))])
def test_a_png_or_jpeg_is_read_by_ocr(name: str, data: bytes) -> None:
    extraction = extract_document(name, data)
    assert extraction.source == "OCR"
    assert "pump" in extraction.text.lower()


def test_a_pdf_with_a_text_layer_is_not_marked_as_ocr() -> None:
    extraction = extract_document("spec.pdf", pdf_with_text([LINE]))
    assert extraction.source == "TEXT"
    assert extraction.text == LINE


def test_a_mixed_pdf_keeps_each_page_and_is_marked_as_ocr() -> None:
    writer = PdfWriter()
    writer.append(PdfReader(BytesIO(pdf_with_text(["Page one has a text layer."]))))
    writer.append(PdfReader(BytesIO(scanned_pdf(["Page two is a scan."]))))
    out = BytesIO()
    writer.write(out)
    extraction = extract_document("mixed.pdf", out.getvalue())
    pages = text_pages(extraction.text)
    assert extraction.source == "OCR"
    assert "text layer" in pages[1]
    assert "scan" in pages[2].lower()


def test_a_scanned_pdf_over_the_page_cap_is_refused_before_any_reading() -> None:
    error = _rejected(lambda: extract_document("scan.pdf", scanned_pdf([LINE] * 21)))
    assert error.status_code == 413
    assert error.detail["code"] == "DOCUMENT_TOO_MANY_PAGES"


def test_the_page_cap_counts_only_pages_that_need_ocr(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(documents, "MAX_OCR_PAGES", 1)
    writer = PdfWriter()
    writer.append(PdfReader(BytesIO(pdf_with_text(["Text one.", "Text two.", "Text three."]))))
    writer.append(PdfReader(BytesIO(scanned_pdf([LINE]))))
    out = BytesIO()
    writer.write(out)
    assert extract_document("mixed.pdf", out.getvalue()).source == "OCR"


def test_ocr_past_the_time_limit_stops_with_a_clear_code(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(documents, "OCR_TIME_LIMIT_SECONDS", 0.0)
    error = _rejected(lambda: extract_document("scan.png", scanned_png(LINE)))
    assert error.status_code == 422
    assert error.detail["code"] == "OCR_TIMEOUT"


def test_a_missing_ocr_library_is_a_server_error_not_an_unreadable_file(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(documents, "_ocr_engine", None)
    monkeypatch.setitem(sys.modules, "rapidocr_onnxruntime", None)  # makes the import fail
    error = _rejected(lambda: extract_document("scan.png", scanned_png(LINE)))
    assert error.status_code == 503 and error.detail["code"] == "OCR_UNAVAILABLE"


def test_a_blank_scan_has_no_text_and_is_refused_as_empty() -> None:
    error = _rejected(lambda: extract_document("scan.pdf", blank_pdf(1)))
    assert error.status_code == 422
    assert error.detail["code"] == "EMPTY_DOCUMENT"


def test_an_image_with_the_wrong_signature_is_unreadable() -> None:
    error = _rejected(lambda: extract_document("scan.png", b"Item 1: pump, 12 units"))
    assert error.status_code == 422 and error.detail["code"] == "UNREADABLE_DOCUMENT"


def test_the_upload_size_limit_still_applies_to_images() -> None:
    error = _rejected(lambda: extract_document("scan.png", b"\x89PNG\r\n\x1a\n" + b"0" * documents.MAX_UPLOAD_BYTES))
    assert error.status_code == 413 and error.detail["code"] == "DOCUMENT_TOO_LARGE"


def test_items_read_from_ocr_text_stay_needs_review_and_quotes_are_checked_exactly() -> None:
    version_id = uuid4()
    pages = text_pages(extract_document("scan.png", scanned_png(LINE)).text)
    quote = pages[1].strip()

    def citation(text: str) -> Citation:
        return Citation(document_version_id=version_id, page=1, clause_ref="Item 1", verbatim_quote=text)

    proposed = ExtractedItemInput(
        description=CitedField(value="Submersible sewage pump", citation=citation(quote)),
        quantity=CitedField(value="12", citation=citation("Item 9: gate valve")),
    )
    item = ItemService()._document_item(uuid4(), version_id, uuid4(), "DOC-000001-001", proposed, pages)
    assert item.verification_status == "NEEDS_REVIEW"
    assert item.match_status == "NEEDS_REVIEW"
    assert item.details_json["fields"]["description"]["citation"] is not None
    assert item.details_json["fields"]["quantity"]["citation"] is None
    assert item.details_json["fields"]["quantity"]["verification_status"] == "NEEDS_REVIEW"
