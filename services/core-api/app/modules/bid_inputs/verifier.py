"""Checks each proposed bid input against the passages it cites. Pure: no I/O, no database.

Every item goes through the grounded-answer verifier (document_qa.verifier.verify_claims), so the same rules hold:
quotes are verbatim passage text, numbers and capitalised words appear in the quote, and cited passages were retrieved.
A deadline also needs its date_text to appear verbatim in one of its quotes. Dates are never parsed here or anywhere.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from uuid import UUID

from app.modules.bid_inputs.schemas import LIST_NAMES, ModelInputs
from app.modules.document_qa.verifier import Citation, Claim, verify_claims


@dataclass(frozen=True)
class VerifiedItem:
    text: str
    citations: tuple[Citation, ...]
    kind: str | None = None
    date_text: str | None = None


@dataclass(frozen=True)
class VerifiedInputs:
    lists: dict[str, list[VerifiedItem]]
    kept: int
    dropped: int


def _normal(text: str) -> str:
    return " ".join(text.split())


def _date_as_written(date_text: str, citations: tuple[Citation, ...]) -> bool:
    return any(_normal(date_text) in _normal(citation.quote) for citation in citations)


def verify_inputs(raw: ModelInputs, retrieved: Mapping[UUID, str]) -> VerifiedInputs:
    """Keep the items that pass every rule, sorted into their list. `retrieved` maps each passage id the model saw to its text."""
    lists: dict[str, list[VerifiedItem]] = {name: [] for name in LIST_NAMES}
    kept = dropped = 0
    for name in LIST_NAMES:
        for item in getattr(raw, name):
            citations = tuple(Citation(chunk_id=c.chunk_id, quote=c.quote) for c in item.citations)
            claim = Claim(text=item.text.strip(), citations=citations)
            grounded = verify_claims([claim], retrieved).kept
            if not grounded or (name == "deadlines" and not _date_as_written(item.date_text, citations)):
                dropped += 1
                continue
            kept += 1
            kind = getattr(item, "kind", None)
            date_text = getattr(item, "date_text", None)
            lists[name].append(VerifiedItem(text=claim.text, citations=citations, kind=kind, date_text=date_text))
    return VerifiedInputs(lists=lists, kept=kept, dropped=dropped)
