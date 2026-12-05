"""Conservative offline experiment; not wired into the application or live recorder."""

from collections.abc import Mapping
import re
from uuid import UUID

from app.modules.document_qa.verifier import Citation, Claim, missing_names

_REQUEST = re.compile(r"\bdate\s+limite\s+de\s+r[ée]ception\s+des\s+offres\b", re.IGNORECASE)
_LOT = re.compile(r"\blot\s*[-:#]?\s*\d+\b", re.IGNORECASE)
_LOT_ID = re.compile(r"\blot\s*[-:#]?\s*0*(\d+)\b", re.IGNORECASE)
_LINE = re.compile(
    r"date\s+limite\s+de\s+r[ée]ception\s+des\s+offres\s*:\s*"
    r"\d{2}/\d{2}/\d{4}\s+[àa]\s+\d{1,2}:\d{2}", re.IGNORECASE
)
_VALIDITY_REQUEST = re.compile(r"\bvalidit[ée]\s+de\s+l[’']offre\b", re.IGNORECASE)
_VALIDITY_LINE = re.compile(
    r"date\s+limite\s+de\s+validit[ée]\s+de\s+l[’']offre\s*:\s*\d+\s+(?:jour|mois|an)s?\b",
    re.IGNORECASE,
)


def select(question: str, passages: Mapping[UUID, str]) -> Claim | None:
    """Select one exact deadline only when all matching passages agree and names are present.

    Lot-specific requests deliberately abstain: this experiment cannot link a deadline
    to a lot across chunk boundaries. It supports only this narrow question form.
    """
    if _LOT.search(question) or missing_names(question, list(passages.values())):
        return None
    pattern = _LINE if _REQUEST.search(question) else _VALIDITY_LINE if _VALIDITY_REQUEST.search(question) else None
    if pattern is None:
        return None
    if len({int(lot) for text in passages.values() for lot in _LOT_ID.findall(text)}) > 1:
        return None
    matches = [(chunk, m.group()) for chunk, text in passages.items() for m in pattern.finditer(text)]
    values = {" ".join(quote.casefold().split()) for _, quote in matches}
    if len(values) != 1:
        return None
    chunk, quote = matches[0]
    return Claim(text=quote, citations=(Citation(chunk_id=chunk, quote=quote),))
