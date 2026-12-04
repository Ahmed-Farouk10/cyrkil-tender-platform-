"""Checks the claims of a grounded answer against the passages they cite. Pure: no I/O, no database.

The model's wording is never trusted. A claim is kept only if every rule holds; otherwise it is dropped and counted:
  (d) it has a text and at least one citation;
  (c) every cited passage was among the passages retrieved for this question;
  (a) every quote is a verbatim substring of its passage, after whitespace normalisation;
  (b) every number, all-caps code and capitalised word in the claim appears in its quotes;
  (e) it is a statement: a claim that is a question asserts nothing and is dropped.
When no claim survives, or the best retrieval score is under MIN_RELEVANCE, the answer is an abstention.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
import re
from typing import Literal
from uuid import UUID

# Best full-text rank among retrieved passages below which the documents are treated as silent on the question.
MIN_RELEVANCE = 0.02
ABSTAIN_TEXT = "I don't know: this is not in the tender documents I have."

_NUMBER = re.compile(r"\d+(?:[.,/:-]\d+)*")
_CODE = re.compile(r"\b[A-Z]{2,}[A-Z0-9]*(?:[-/.][A-Z0-9]+)*\b")
_CAPITALISED = re.compile(r"\b[A-Z][^\W\d_]+\b")
_LETTERS = re.compile(r"[^\W\d_]+")
# Capitalised only because they open a sentence; not names. Any other capitalised word must appear in the quotes.
_FUNCTION_WORDS = frozenset(
    {"the", "a", "an", "this", "that", "these", "those", "it", "its", "in", "on", "at", "for", "if", "when", "each",
     "all", "any", "no", "under", "after", "before", "by", "to", "of", "and", "or", "with", "where", "unless"}
)

AnswerStatus = Literal["ANSWERED", "PARTIAL", "ABSTAINED"]


@dataclass(frozen=True)
class Citation:
    chunk_id: UUID
    quote: str


@dataclass(frozen=True)
class Claim:
    text: str
    citations: tuple[Citation, ...]


@dataclass(frozen=True)
class Verification:
    kept: list[Claim]
    dropped: int


@dataclass(frozen=True)
class Composed:
    status: AnswerStatus
    text: str


def _normal(text: str) -> str:
    return " ".join(text.split())


def _verbatim(quote: str, passage: str) -> bool:
    return bool(_normal(quote)) and _normal(quote) in _normal(passage)


def _supported(claim_text: str, quotes: Sequence[str]) -> bool:
    quote_text = " ".join(quotes)
    if not set(_NUMBER.findall(claim_text)) <= set(_NUMBER.findall(quote_text)):
        return False
    if not set(_CODE.findall(claim_text)) <= set(_CODE.findall(quote_text)):
        return False
    quoted_words = {word.casefold() for word in _LETTERS.findall(quote_text)}
    names = [word for word in _CAPITALISED.findall(claim_text) if word.casefold() not in _FUNCTION_WORDS]
    return all(word.casefold() in quoted_words for word in names)


def _holds(claim: Claim, retrieved: Mapping[UUID, str]) -> bool:
    if not claim.text.strip() or not claim.citations:  # (d)
        return False
    if claim.text.strip().endswith("?"):  # (e)
        return False
    if any(citation.chunk_id not in retrieved for citation in claim.citations):  # (c)
        return False
    if not all(_verbatim(citation.quote, retrieved[citation.chunk_id]) for citation in claim.citations):  # (a)
        return False
    return _supported(claim.text, [citation.quote for citation in claim.citations])  # (b)


def verify_claims(claims: Sequence[Claim], retrieved: Mapping[UUID, str]) -> Verification:
    """Keep the claims that pass every rule. `retrieved` maps each passage id the model saw to its text."""
    kept = [claim for claim in claims if _holds(claim, retrieved)]
    return Verification(kept=kept, dropped=len(claims) - len(kept))


def compose_answer(
    kept: Sequence[Claim], unanswered: Sequence[str], best_score: float, searched: str
) -> Composed:
    """The answer shown to the user. Abstains exactly, with what was searched, when nothing is grounded."""
    if best_score < MIN_RELEVANCE or not kept:
        return Composed(status="ABSTAINED", text=f"{ABSTAIN_TEXT}\nSearched: {searched}.")
    lines = [claim.text for claim in kept] + [f"Not found: {part}" for part in unanswered]
    return Composed(status="PARTIAL" if unanswered else "ANSWERED", text="\n".join(lines))
