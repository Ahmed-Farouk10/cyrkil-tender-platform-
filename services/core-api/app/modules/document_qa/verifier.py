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
import unicodedata
from uuid import UUID

# Best full-text rank among retrieved passages below which the documents are treated as silent on the question.
MIN_RELEVANCE = 0.02
ABSTAIN_TEXT = "I don't know: this is not in the tender documents I have."

_NUMBER = re.compile(r"\d+(?:[.,/:-]\d+)*")
_CODE = re.compile(r"\b[A-Z]{2,}[A-Z0-9]*(?:[-/.][A-Z0-9]+)*\b")
_CAPITALISED = re.compile(r"\b[A-Z][^\W\d_]+\b")
_LETTERS = re.compile(r"[^\W\d_]+")
# Capitalised only because they open a sentence; not names. Tender documents come in English, French, Spanish,
# Portuguese and German, so their articles and pronouns are listed too. Any other capitalised word must be quoted.
_FUNCTION_WORDS = frozenset(
    {"the", "a", "an", "this", "that", "these", "those", "it", "its", "in", "on", "at", "for", "if", "when", "each",
     "all", "any", "no", "under", "after", "before", "by", "to", "of", "and", "or", "with", "where", "unless",
     # fr
     "le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "ce", "cet", "cette", "ces", "il", "elle", "ils",
     "elles", "en", "au", "aux", "pour", "chaque", "tout", "toute", "tous", "toutes", "aucun", "aucune", "si", "dans",
     "sur", "par", "avec", "selon", "et", "ou",
     # es / pt
     "el", "los", "las", "una", "unos", "unas", "lo", "este", "esta", "estos", "estas", "o", "os", "as", "um", "uma",
     "para", "por", "con", "com", "cada", "todo", "toda", "e", "y", "del", "dos", "das", "na", "no", "em",
     # de
     "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "dieser", "diese", "dieses", "es", "sie",
     "für", "jeder", "jede", "alle", "kein", "keine", "bei", "nach", "vor", "mit", "und", "oder"}
)
# Question words of five or more letters that name no topic. Only these are exempt from the topic check.
_QUESTION_WORDS = frozenset(
    {"quelle", "quelles", "combien", "comment", "pourquoi", "quand", "quoi", "which", "where", "when", "what", "there",
     "their", "about", "should", "could", "welche", "welcher", "wann", "wieviel", "cuando", "cuanto", "cuales"}
)
# Typographic forms that mean the same character; folded before any comparison so a straight apostrophe in a quote
# matches the curly one in the document. Meaning is never changed by this.
_FOLD = str.maketrans(
    {"\u2019": "'", "\u2018": "'", "\u201c": '"', "\u201d": '"', "\u00a0": " ", "\u202f": " ",
     "\u2013": "-", "\u2014": "-"}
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


def normalize_text(text: str) -> str:
    """Whitespace collapsed and typographic forms folded: how every quote and passage is compared."""
    return " ".join(text.translate(_FOLD).split())


def _verbatim(quote: str, passage: str) -> bool:
    return bool(normalize_text(quote)) and normalize_text(quote) in normalize_text(passage)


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


def _fold(word: str) -> str:
    """Lower case without accents, so "caméra" and "camera" meet."""
    return "".join(c for c in unicodedata.normalize("NFKD", word.casefold()) if not unicodedata.combining(c))


def missing_names(question: str, passages: Sequence[str]) -> list[str]:
    """Names and codes the question asks about that no retrieved passage contains. Its first word is skipped: it is
    capitalised only because it opens the sentence. Answering such a question would describe something else."""
    passage_words = {word.casefold() for text in passages for word in _LETTERS.findall(normalize_text(text))}
    passage_codes = {code for text in passages for code in _CODE.findall(text)}
    words = _CAPITALISED.findall(question)
    if question[:1].isupper() and words:
        words = words[1:]
    names = [w for w in words if w.casefold() not in _FUNCTION_WORDS and w.casefold() not in passage_words]
    codes = [c for c in _CODE.findall(question) if c not in passage_codes and c.casefold() not in passage_words]
    return list(dict.fromkeys([*names, *codes]))


def unmatched_topics(question: str, kept: Sequence[Claim]) -> list[str]:
    """The question's topic words, when no kept claim or quote mentions any of them. An answer about other things is not
    an answer, even when its quotes are verbatim. Words match on their first five letters, accents folded, so
    inflections match; a question answered in another language can still fail this and abstain."""
    if not kept:
        return []
    said = {_fold(w)[:5] for c in kept for w in _LETTERS.findall(" ".join([c.text, *(q.quote for q in c.citations)]))}
    topics = [w for w in _LETTERS.findall(question) if len(w) >= 5 and _fold(w) not in _QUESTION_WORDS]
    if not topics or any(_fold(w)[:5] in said for w in topics):
        return []
    return list(dict.fromkeys(topics))


PAUSED_TEXT = "AI is paused until 00:00 UTC (daily limit). Your documents are still searchable."


def compose_paused(searched: str) -> Composed:
    """The answer when the daily AI budget is spent and the fallback failed too. Says so; never a silent failure."""
    return Composed(status="PAUSED", text=f"{PAUSED_TEXT}\nSearched: {searched}.")


def compose_answer(
    kept: Sequence[Claim], unanswered: Sequence[str], best_score: float, searched: str, *, missing: Sequence[str]
) -> Composed:
    """The answer shown to the user. Abstains exactly, with what was searched, when nothing is grounded or when the
    question names something the documents never mention."""
    if missing:
        return Composed(
            status="ABSTAINED", text=f"{ABSTAIN_TEXT}\nNot found: {', '.join(missing)}.\nSearched: {searched}."
        )
    if best_score < MIN_RELEVANCE or not kept:
        return Composed(status="ABSTAINED", text=f"{ABSTAIN_TEXT}\nSearched: {searched}.")
    lines = [claim.text for claim in kept] + [f"Not found: {part}" for part in unanswered]
    return Composed(status="PARTIAL" if unanswered else "ANSWERED", text="\n".join(lines))
