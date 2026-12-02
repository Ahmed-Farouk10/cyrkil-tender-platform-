"""Deterministic citation and confidence guardrails for AI outputs."""

import re

from prometheus_client import Counter

from app.schemas import ExtractedClause, GroundedNoticeInput, HsMatchResponse

_BRACKET_REF_PATTERN = re.compile(r"\[([^\[\]]+)\]")

GUARDRAIL_REJECTIONS = Counter(
    "cyrkil_ai_guardrail_rejections_total",
    "AI outputs downgraded to NEEDS_REVIEW by citation/confidence guardrails.",
    ["kind"],
)

CONFIDENCE_THRESHOLD = 0.80


def normalize_whitespace(text: str) -> str:
    """Collapse consecutive whitespace into single spaces and strip ends."""
    return " ".join(text.split())


def verify_clause_citation(
    clause: ExtractedClause,
    source_pages: dict[int, str],
) -> ExtractedClause:
    """Verify that a clause's verbatim quote exists on the cited page and meets confidence."""
    page_text = source_pages.get(clause.page_number, "")
    normalized_quote = normalize_whitespace(clause.verbatim_quote).lower()
    normalized_page = normalize_whitespace(page_text).lower()

    reasons: list[str] = []
    if not normalized_page or normalized_quote not in normalized_page:
        reasons.append(f"verbatim_quote not found on page {clause.page_number}")
    if clause.confidence < CONFIDENCE_THRESHOLD:
        reasons.append(
            f"confidence {clause.confidence:.2f} below threshold {CONFIDENCE_THRESHOLD:.2f}"
        )

    if reasons:
        GUARDRAIL_REJECTIONS.labels("clause").inc()
        return clause.model_copy(
            update={
                "verification_status": "NEEDS_REVIEW",
                "guardrail_reason": "; ".join(reasons),
            }
        )

    return clause.model_copy(
        update={
            "verification_status": "VERIFIED",
            "guardrail_reason": None,
        }
    )


def verify_hs_match_citation(
    match: HsMatchResponse,
    source_text: str | None = None,
) -> HsMatchResponse:
    """Verify HS/CPV match citation grounding and confidence threshold."""
    reasons: list[str] = []
    if match.guardrail_reason:
        reasons.append(match.guardrail_reason)
    if source_text is not None:
        normalized_quote = normalize_whitespace(match.verbatim_quote).lower()
        normalized_source = normalize_whitespace(source_text).lower()
        if not normalized_source or normalized_quote not in normalized_source:
            reasons.append("verbatim_quote not found in source_text")

    if match.confidence < CONFIDENCE_THRESHOLD:
        reasons.append(
            f"confidence {match.confidence:.2f} below threshold {CONFIDENCE_THRESHOLD:.2f}"
        )

    if reasons:
        GUARDRAIL_REJECTIONS.labels("hs_match").inc()
        return match.model_copy(
            update={
                "verification_status": "NEEDS_REVIEW",
                "guardrail_reason": "; ".join(reasons),
            }
        )

    return match.model_copy(
        update={
            "verification_status": "VERIFIED",
            "guardrail_reason": None,
        }
    )


def _deterministic_notices_summary(notices: list[GroundedNoticeInput]) -> str:
    lines = [
        f"Verified live official tenders ({len(notices)} matching notices):"
    ]
    for n in notices[:8]:
        dl = n.deadline[:10] if n.deadline else "See official notice"
        lines.append(
            f"- [{n.external_ref}] ({n.portal} · {n.country}) — {n.title} | Buyer: {n.buyer_name} | Deadline: {dl}"
        )
    return "\n".join(lines)


def verify_grounded_answer(
    answer: str,
    notices: list[GroundedNoticeInput],
) -> tuple[str, list[str], list[str], str]:
    """Ensure an LLM procurement answer cites ONLY supplied official notice refs."""
    if not notices:
        return (
            "No matching live official tenders were found for this query across the connected portals.",
            [],
            [],
            "NO_MATCHING_NOTICES",
        )

    allowed_refs = {n.external_ref for n in notices}
    found_refs = [m.strip() for m in _BRACKET_REF_PATTERN.findall(answer) if m.strip()]

    valid_refs: list[str] = []
    ungrounded_refs: list[str] = []
    for ref in found_refs:
        if ref in allowed_refs:
            if ref not in valid_refs:
                valid_refs.append(ref)
        elif ref not in ungrounded_refs:
            ungrounded_refs.append(ref)

    if ungrounded_refs or not valid_refs:
        GUARDRAIL_REJECTIONS.labels("grounded_ask").inc()
        return (
            _deterministic_notices_summary(notices),
            [n.external_ref for n in notices[:8]],
            ungrounded_refs,
            "DETERMINISTIC_FALLBACK",
        )

    return (answer.strip(), valid_refs, [], "VERIFIED_ZERO_HALLUCINATION")
