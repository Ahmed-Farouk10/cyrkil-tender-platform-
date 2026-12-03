"""PDF text extraction: pages keep their order, scanned PDFs are refused, and malformed input is never guessed at."""

import pytest
from fastapi import HTTPException

from app.modules.items import documents
from app.modules.items.documents import extract_text, text_pages
from tests.pdf_builder import blank_pdf, pdf_with_text


def _rejected(call) -> HTTPException:  # type: ignore[no-untyped-def]
    with pytest.raises(HTTPException) as raised:
        call()
    return raised.value


def test_each_page_of_a_text_pdf_keeps_its_own_page_number() -> None:
    data = pdf_with_text(["Item one: submersible pump", "Item two: gate valve"])
    pages = text_pages(extract_text("spec.pdf", data))
    assert sorted(pages) == [1, 2]
    assert "submersible pump" in pages[1]
    assert "gate valve" in pages[2]


def test_a_pdf_without_a_text_layer_is_refused_with_the_scanned_message() -> None:
    error = _rejected(lambda: extract_text("scan.pdf", blank_pdf(2)))
    assert error.status_code == 422
    assert error.detail == {"code": "SCANNED_PDF", "message": "scanned PDF, no text layer: not supported"}


def test_bytes_named_pdf_but_not_pdf_are_unreadable() -> None:
    error = _rejected(lambda: extract_text("spec.pdf", b"Item 1: pump, 12 units"))
    assert error.status_code == 422 and error.detail["code"] == "UNREADABLE_DOCUMENT"


def test_a_truncated_pdf_is_unreadable_not_a_server_error() -> None:
    truncated = pdf_with_text(["Item one"])[:120]
    error = _rejected(lambda: extract_text("spec.pdf", truncated))
    assert error.status_code == 422 and error.detail["code"] == "UNREADABLE_DOCUMENT"


def test_a_pdf_over_the_page_limit_is_too_large_not_unreadable(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(documents, "MAX_PDF_PAGES", 1)
    error = _rejected(lambda: extract_text("spec.pdf", pdf_with_text(["one", "two"])))
    assert error.status_code == 413 and error.detail["code"] == "DOCUMENT_TOO_LARGE"


def test_an_unsupported_extension_is_still_refused() -> None:
    error = _rejected(lambda: extract_text("spec.xls", b"anything"))
    assert error.status_code == 415 and error.detail["code"] == "UNSUPPORTED_DOCUMENT"
