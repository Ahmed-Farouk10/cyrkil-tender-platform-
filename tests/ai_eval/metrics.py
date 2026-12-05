"""Scoring for the document Q&A evaluation. Pure: no I/O. The runner builds one row per question and calls these.

A row holds: id, answerable, expected ({page, quote_contains, fact} or None), status, shown (the verified claims the
user sees, each with its citations {page, quote}), shown_verify_failures (claims shown that verify_claims rejects
when re-checked; must be 0) and retrieved_pages (best first).
"""

from collections.abc import Mapping, Sequence
import re
from typing import Any

ANSWERED_STATUSES = ("ANSWERED", "PARTIAL")
ABSTAINED = "ABSTAINED"
FAILED = "FAILED"
K_VALUES = (1, 3, 8)

# A thousands separator (horizontal whitespace, comma or dot) sits between digits and is followed by exactly three
# digits: "19,200,000", "19 200 000" and "19200000" all become "19200000".
_THOUSANDS = re.compile(r"(?<=\d)(?:[^\S\n]|[,.])(?=\d{3}(?!\d))")


def numbers(text: str) -> set[str]:
    """The figures in a text, with thousands separators removed."""
    return set(re.findall(r"\d+", _THOUSANDS.sub("", text)))


def _normal(text: str) -> str:
    return " ".join(text.split())


def cites_gold(claim: Mapping[str, Any], expected: Mapping[str, Any]) -> bool:
    """The claim cites the gold page with a quote that contains the gold text."""
    gold_text = _normal(expected["quote_contains"])
    return any(c["page"] == expected["page"] and gold_text in _normal(c["quote"]) for c in claim["citations"])


def contradicts(claim_text: str, expected: Mapping[str, Any]) -> bool:
    """The claim states a figure that the gold fact does not contain. Checked only when the gold fact has a figure."""
    fact = numbers(expected["fact"])
    return bool(fact) and not numbers(claim_text) <= fact


def score_row(row: Mapping[str, Any]) -> dict[str, Any]:
    """Pass or fail for one question. Answerable: answered, a shown claim cites the gold, nothing contradicts it.
    Unanswerable: abstained. FAILED never passes."""
    expected = row["expected"]
    shown = row["shown"]
    if expected is None:
        return {"pass": row["status"] == ABSTAINED, "contradicting": 0, "cites_gold": 0}
    contradicting = sum(1 for claim in shown if contradicts(claim["text"], expected))
    cites = sum(1 for claim in shown if cites_gold(claim, expected))
    passed = row["status"] in ANSWERED_STATUSES and cites > 0 and contradicting == 0
    return {"pass": passed, "contradicting": contradicting, "cites_gold": cites}


def _rate(numerator: int, denominator: int) -> float | None:
    return round(numerator / denominator, 4) if denominator else None


def aggregate(rows: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    scored = [(row, score_row(row)) for row in rows]
    answerable = [(row, s) for row, s in scored if row["expected"] is not None]
    unanswerable = [(row, s) for row, s in scored if row["expected"] is None]

    shown_total = sum(len(row["shown"]) for row, _ in scored)
    failed_verification = sum(row["shown_verify_failures"] for row, _ in scored)
    contradicting = sum(s["contradicting"] for _, s in scored)

    claims_on_answerable = [claim for row, _ in answerable for claim in row["shown"]]
    correct_citations = sum(s["cites_gold"] for _, s in answerable)

    abstained = sum(1 for row, _ in scored if row["status"] == ABSTAINED)
    abstained_unanswerable = sum(1 for row, _ in unanswerable if row["status"] == ABSTAINED)
    passed = sum(1 for _, s in answerable if s["pass"])

    return {
        # Hallucination: a claim shown to the user that is not supported by its quote. Gated at 0.
        "hallucination": {
            "shown_claims": shown_total,
            "failed_verification": failed_verification,
            "rate": _rate(failed_verification, shown_total),
        },
        # Grounded (verbatim, verified) but answering a narrower question than asked, e.g. one lot's value for the
        # whole framework. Not invented, so not hallucination; reported so it can be improved, never hidden.
        "off_target": {
            "claims": contradicting,
            "rate": _rate(contradicting, shown_total),
        },
        "citation_accuracy": {
            "claims": len(claims_on_answerable),
            "correct": correct_citations,
            "rate": _rate(correct_citations, len(claims_on_answerable)),
        },
        "abstention": {
            "unanswerable": len(unanswerable),
            "abstained": abstained_unanswerable,
            "answered": sum(1 for row, _ in unanswerable if row["status"] in ANSWERED_STATUSES),
            "failed": sum(1 for row, _ in unanswerable if row["status"] == FAILED),
            "recall": _rate(abstained_unanswerable, len(unanswerable)),
            "precision": _rate(abstained_unanswerable, abstained),
        },
        "answer_recall": {
            "answerable": len(answerable),
            "answered": sum(1 for row, _ in answerable if row["status"] in ANSWERED_STATUSES),
            "passed": passed,
            "rate": _rate(passed, len(answerable)),
        },
        "retrieval_recall": {
            str(k): _rate(
                sum(1 for row, _ in answerable if row["expected"]["page"] in row["retrieved_pages"][:k]),
                len(answerable),
            )
            for k in K_VALUES
        },
        "exact_span_recall": {
            str(k): _rate(
                sum(
                    1 for row, _ in answerable
                    if any(
                        span["page"] == row["expected"]["page"]
                        and _normal(row["expected"]["quote_contains"]) in _normal(span["text"])
                        for span in row.get("retrieved_spans", [])[:k]
                    )
                ),
                len(answerable),
            )
            for k in K_VALUES
        },
        "ui_visibility": {
            "shown_claims": sum(len(row.get("ui_shown", [])) for row, _ in scored),
            "unanswerable_shown_claims": sum(len(row.get("ui_shown", [])) for row, _ in unanswerable),
            "abstentions_with_shown_claims": sum(
                bool(row.get("ui_shown", [])) for row, _ in scored if row["status"] == ABSTAINED
            ),
        },
        "final_response": {
            "claims": sum(len(row.get("response_claims", [])) for row, _ in scored),
            "unanswerable_claims": sum(len(row.get("response_claims", [])) for row, _ in unanswerable),
            "abstentions_with_claims": sum(
                bool(row.get("response_claims", [])) for row, _ in scored if row["status"] == ABSTAINED
            ),
            "abstentions_with_extra_text": sum(
                row.get("answer") != "I don't know."
                for row, _ in scored if row["status"] == ABSTAINED
            ),
            "unaccounted_lines": sum(
                1 for row, _ in scored if row["status"] in ANSWERED_STATUSES
                for line in row.get("answer", "").splitlines()
                if line and line not in {claim["text"] for claim in row.get("response_claims", [])}
            ),
            "claims_missing_from_answer": sum(
                claim["text"] not in row.get("answer", "").splitlines()
                for row, _ in scored for claim in row.get("response_claims", [])
            ),
        },
    }
