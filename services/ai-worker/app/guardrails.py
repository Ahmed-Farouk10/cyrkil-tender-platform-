"""Deterministic citation and confidence guardrails for AI outputs."""

import re

from prometheus_client import Counter

from app.schemas import CitedField, ExtractedClause, ExtractedItem, GroundedNoticeInput, HsMatchResponse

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


_NUMBER = re.compile(r"\d+(?:[.,]\d+)?")


def _verify_field(field: CitedField, version_id: object, source_pages: dict[int, str], number: bool) -> CitedField:
    cite = field.citation
    reasons: list[str] = []
    grounded = False
    if cite is None:
        reasons.append("no verbatim_quote")
    else:
        quote = normalize_whitespace(cite.verbatim_quote).lower()
        page = normalize_whitespace(source_pages.get(cite.page, "")).lower()
        if cite.document_version_id != version_id or not quote or quote not in page:
            reasons.append(f"verbatim_quote not found on page {cite.page}")
        elif number:
            grounded = any(
                float(n.replace(",", ".")) == float(field.value) for n in _NUMBER.findall(cite.verbatim_quote)
            )
        else:
            grounded = normalize_whitespace(field.value).lower() in quote
        if not grounded and not reasons:
            reasons.append("value is not written in the quote")
    if field.confidence < CONFIDENCE_THRESHOLD:
        reasons.append(f"confidence {field.confidence:.2f} below threshold {CONFIDENCE_THRESHOLD:.2f}")
    if reasons:
        GUARDRAIL_REJECTIONS.labels("item_field").inc()
    return field.model_copy(
        update={
            # An ungrounded citation is dropped rather than shown as if it supported the value.
            "citation": cite if grounded else None,
            "verification_status": "NEEDS_REVIEW" if reasons else "VERIFIED",
            "guardrail_reason": "; ".join(reasons) or None,
        }
    )


def verify_item(item: ExtractedItem, version_id: object, source_pages: dict[int, str]) -> ExtractedItem:
    """Apply the citation rule to every field of one extracted item."""

    def check(field: CitedField, number: bool = False) -> CitedField:
        return _verify_field(field, version_id, source_pages, number)

    return ExtractedItem(
        description=check(item.description),
        quantity=check(item.quantity, number=True) if item.quantity else None,
        unit=check(item.unit) if item.unit else None,
        specifications=[check(f) for f in item.specifications],
        certificates=[check(f) for f in item.certificates],
    )


def ground_hs_evidence(
    match: HsMatchResponse,
    source_text: str | None,
    requirements: list[str],
    candidate_product: str | None,
) -> HsMatchResponse:
    """Keep only matching phrases found in the cited text; compute what the candidate does not evidence."""
    cited = normalize_whitespace(f"{match.verbatim_quote} {source_text or ''}").lower()
    candidate = normalize_whitespace(candidate_product or "").lower()
    return match.model_copy(
        update={
            "matched_because": [
                p for p in match.matched_because if p.strip() and normalize_whitespace(p).lower() in cited
            ],
            # Deterministic, never taken from the model: only a requirement written in the candidate counts.
            "missing_for_compliance": [
                r for r in requirements if normalize_whitespace(r).lower() not in candidate or not candidate
            ],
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
