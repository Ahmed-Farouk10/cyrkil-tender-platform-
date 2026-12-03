"""Deterministic item rules: citation checks and certificate compliance. No AI, no name similarity."""

from datetime import date
from decimal import Decimal, InvalidOperation
import re
from uuid import UUID

from app.db.models import SupplierCertificate
from app.modules.diff.rules import evaluate_supplier_certs
from app.modules.items.schemas import CitedField

_NUMBER = re.compile(r"\d+(?:[.,]\d+)?")


def normalize(text: str) -> str:
    return " ".join(text.split()).casefold()


def quote_on_page(field: CitedField, version_id: UUID, pages: dict[int, str]) -> bool:
    cite = field.citation
    if cite is None or cite.document_version_id != version_id:
        return False
    quote = normalize(cite.verbatim_quote)
    return bool(quote) and quote in normalize(pages.get(cite.page, ""))


def check_field(field: CitedField, version_id: UUID, pages: dict[int, str], *, number: bool = False) -> CitedField:
    """Keep a citation only if its quote is in the stored text and contains the value itself."""
    found = quote_on_page(field, version_id, pages)
    if found and number:
        try:
            wanted = Decimal(field.value)
        except InvalidOperation:
            found = False
        else:
            found = any(Decimal(n.replace(",", ".")) == wanted for n in _NUMBER.findall(field.citation.verbatim_quote))
    elif found:
        found = normalize(field.value) in normalize(field.citation.verbatim_quote)
    if not found:
        return field.model_copy(update={"citation": None, "verification_status": "NEEDS_REVIEW"})
    return field


def item_compliance(
    required_certs: list[str],
    specifications: list[str],
    certs: list[SupplierCertificate],
    min_valid_date: date,
) -> tuple[str, list[str], list[str]]:
    """(status, certificate gaps, specifications no verified certificate evidences).

    Only an identical code of a verified, unexpired certificate satisfies anything.
    """
    if not required_certs and not specifications:
        return "NOT_ASSESSED", [], []
    _, gaps = evaluate_supplier_certs(certs, required_certs, min_valid_date)
    held = {c.cert_code for c in certs if c.verification_status == "VERIFIED" and c.expires_at >= min_valid_date}
    unevidenced = [s for s in specifications if s not in held]
    status = "NON_COMPLIANT" if gaps else "NEEDS_REVIEW" if unevidenced else "COMPLIANT"
    return status, gaps, unevidenced
