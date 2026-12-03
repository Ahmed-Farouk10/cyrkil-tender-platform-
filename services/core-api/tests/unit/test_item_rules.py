"""Deterministic item rules and document text extraction (no database)."""

from datetime import date
from io import BytesIO
import zipfile

from fastapi import HTTPException
import pytest

from app.db.models import SupplierCertificate
from app.modules.items.documents import extract_text, text_pages
from app.modules.items.rules import item_compliance

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def _cert(code: str, status: str = "VERIFIED", expires: date = date(2030, 1, 1)) -> SupplierCertificate:
    return SupplierCertificate(cert_code=code, cert_scope=code, verification_status=status, expires_at=expires)


@pytest.mark.parametrize("held", ["ISO 9001", "ISO 9001:2008", "iso 9001:2015", "ISO 9001:2015 Annex"])
def test_a_similar_name_is_never_compliant(held: str) -> None:
    status, gaps, _ = item_compliance(["ISO 9001:2015"], [], [_cert(held)], date(2027, 1, 1))
    assert status == "NON_COMPLIANT" and gaps


def test_only_a_verified_unexpired_identical_code_counts() -> None:
    need = ["ISO 9001:2015"]
    assert item_compliance(need, [], [_cert("ISO 9001:2015")], date(2027, 1, 1))[0] == "COMPLIANT"
    for cert in (_cert("ISO 9001:2015", "NEEDS_REVIEW"), _cert("ISO 9001:2015", expires=date(2026, 1, 1))):
        assert item_compliance(need, [], [cert], date(2027, 1, 1))[0] == "NON_COMPLIANT"
    assert item_compliance(need, ["75 kW motor"], [_cert("ISO 9001:2015")], date(2027, 1, 1))[0] == "NEEDS_REVIEW"
    assert item_compliance([], [], [], date(2027, 1, 1))[0] == "NOT_ASSESSED"


def _docx(body: str, prolog: str = "") -> bytes:
    out = BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr("word/document.xml", f'{prolog}<w:document xmlns:w="{W}"><w:body>{body}</w:body></w:document>')
    return out.getvalue()


def test_docx_text_keeps_page_breaks_and_refuses_a_dtd() -> None:
    body = '<w:p><w:r><w:t>One</w:t><w:br w:type="page"/><w:t>Two</w:t></w:r></w:p>'
    assert text_pages(extract_text("a.docx", _docx(body))) == {1: "One", 2: "Two"}
    with pytest.raises(HTTPException):
        extract_text("a.docx", _docx("", '<!DOCTYPE w [<!ENTITY a "aaaa">]>'))
