"""Deterministic citation and confidence guardrails for AI outputs."""

from prometheus_client import Counter

from app.schemas import ExtractedClause, HsMatchResponse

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
