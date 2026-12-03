"""Deterministic bid-file rules: completeness checklist, quote ranking and the draft skeleton.

Pure functions over facts the caller has already loaded. Nothing here calls a model, and no output here
decides bid or no-bid: the checklist reports what is in place, and a person records the decision.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

_QUANT_4 = Decimal("0.0001")


@dataclass(frozen=True)
class BidFacts:
    has_closing_deadline: bool
    sections_total: int
    sections_unapproved: int
    clauses_unverified: int
    quotes_recorded: int
    has_decision: bool


@dataclass(frozen=True)
class ChecklistLine:
    key: str
    label: str
    done: bool


def completeness_checklist(facts: BidFacts) -> tuple[ChecklistLine, ...]:
    """Fixed list of what a complete bid file holds, each line done or open. Order is stable."""
    return (
        ChecklistLine("deadline_published", "Closing deadline is published", facts.has_closing_deadline),
        ChecklistLine(
            "sections_approved",
            "Every bid section is approved",
            facts.sections_total > 0 and facts.sections_unapproved == 0,
        ),
        ChecklistLine(
            "clauses_verified",
            "Every extracted clause is verified against its source",
            facts.clauses_unverified == 0,
        ),
        ChecklistLine("quote_recorded", "At least one supplier quote is recorded", facts.quotes_recorded > 0),
        ChecklistLine("decision_recorded", "A bid or no-bid decision is recorded by a person", facts.has_decision),
    )


@dataclass(frozen=True)
class QuoteFacts:
    quote_id: str
    currency: str
    unit_price: Decimal
    quantity: Decimal
    valid_until: date


@dataclass(frozen=True)
class RankedQuote:
    quote_id: str
    goods_value_base: Decimal | None
    expired: bool
    rank: int | None


def rank_quotes(
    quotes: Sequence[QuoteFacts], rates_to_base: Mapping[str, Decimal], today: date
) -> list[RankedQuote]:
    """Goods value of each quote in the base currency, cheapest first.

    Ranking covers goods value only (unit price times quantity, converted at the user's rate). Freight, duty and
    other landed costs are not in it; the landed-cost calculator covers those. A quote with no rate or an expired
    validity date is listed but not ranked.
    """
    scored: list[tuple[Decimal, str]] = []
    rows: list[RankedQuote] = []
    for quote in quotes:
        expired = quote.valid_until < today
        rate = rates_to_base.get(quote.currency)
        if rate is None or rate <= 0:
            rows.append(RankedQuote(quote.quote_id, None, expired, None))
            continue
        value = (quote.unit_price * quote.quantity * rate).quantize(_QUANT_4, rounding=ROUND_HALF_UP)
        rows.append(RankedQuote(quote.quote_id, value, expired, None))
        if not expired:
            scored.append((value, quote.quote_id))

    rank_of = {quote_id: position for position, (_, quote_id) in enumerate(sorted(scored), start=1)}
    return [
        RankedQuote(row.quote_id, row.goods_value_base, row.expired, rank_of.get(row.quote_id))
        for row in rows
    ]


@dataclass(frozen=True)
class ClauseFacts:
    clause_ref: str
    page_number: int
    category: str
    requirement_text: str
    verbatim_quote: str
    verification_status: str


# Role cues in the buyer's own wording (EN/FR), checked most specific first. The extractor's category is a topic
# (TECHNICAL, FINANCIAL...), not a role, so it is not used here; a clause with no cue goes to other_requirements.
ROLE_CUES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("required_forms", re.compile(r"\b(form|annex|appendix|template|declaration|formulaire|annexe|attestation|modèle)\b", re.I)),
    (
        "evaluation_criteria",
        re.compile(r"\b(criteri\w*|weight\w*|points?|scor\w*|evaluat\w*|award criteri\w*|critères?|pondération|notation|évaluation)\b", re.I),
    ),
    (
        "mandatory_conditions",
        re.compile(r"\b(shall|must|mandatory|required|compulsory|obligatoire|doit|doivent|exigée?s?|requise?s?)\b", re.I),
    ),
)


@dataclass(frozen=True)
class ClauseSplit:
    mandatory_conditions: tuple[ClauseFacts, ...]
    evaluation_criteria: tuple[ClauseFacts, ...]
    required_forms: tuple[ClauseFacts, ...]
    other_requirements: tuple[ClauseFacts, ...]


def clause_role(clause: ClauseFacts) -> str:
    """The card list for a clause, from cue words in its verbatim source quote; other_requirements when none match."""
    for role, pattern in ROLE_CUES:
        if pattern.search(clause.verbatim_quote):
            return role
    return "other_requirements"


def split_clauses(clauses: Sequence[ClauseFacts]) -> ClauseSplit:
    """Group clauses into the card lists by the buyer's wording, keeping page then clause order. Status passes through."""
    buckets: dict[str, list[ClauseFacts]] = {
        "mandatory_conditions": [],
        "evaluation_criteria": [],
        "required_forms": [],
        "other_requirements": [],
    }
    for clause in sorted(clauses, key=lambda c: (c.page_number, c.clause_ref)):
        buckets[clause_role(clause)].append(clause)
    return ClauseSplit(**{name: tuple(items) for name, items in buckets.items()})


@dataclass(frozen=True)
class SkeletonClause:
    clause_ref: str
    page_number: int
    category: str
    requirement_text: str
    verbatim_quote: str


DRAFT_HEADER = (
    "DRAFT skeleton built from the tender's clauses, with no generated wording. Each heading needs the bidder's own "
    "response. The quoted lines are the buyer's text, copied verbatim with their source."
)


def draft_skeleton(clauses: Sequence[SkeletonClause]) -> str:
    """Plain-text skeleton: one section per clause category, each clause with its verbatim source quote."""
    lines = [DRAFT_HEADER]
    for category in sorted({clause.category for clause in clauses}):
        lines.append("")
        lines.append(f"## {category}")
        in_category = sorted(
            (c for c in clauses if c.category == category), key=lambda c: (c.page_number, c.clause_ref)
        )
        for clause in in_category:
            lines.append(f"- {clause.clause_ref} (p.{clause.page_number}): {clause.requirement_text}")
            lines.append(f'  Source: "{clause.verbatim_quote}"')
            lines.append("  Response: [to write]")
    return "\n".join(lines)
