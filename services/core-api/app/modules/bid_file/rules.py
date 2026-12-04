"""Deterministic bid-file rules: completeness checklist, quote ranking and the draft per envelope.

Pure functions over facts the caller has already loaded. Nothing here calls a model, and no output here
decides bid or no-bid: the checklist reports what is in place, and a person records the decision.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from app.modules.supplier_qualification.rules import DocumentFacts, is_valid

_QUANT_4 = Decimal("0.0001")

ENVELOPES = ("TECHNICAL", "FINANCIAL", "ADMINISTRATIVE", "BUYER_FORMS")
ENVELOPE_LABELS = {
    "TECHNICAL": "Technical envelope",
    "FINANCIAL": "Financial envelope",
    "ADMINISTRATIVE": "Administrative envelope",
    "BUYER_FORMS": "Buyer forms",
}
GUARANTEE_KIND_LABELS = {
    "BID_BOND": "Bid bond",
    "PERFORMANCE": "Performance guarantee",
    "ADVANCE_PAYMENT": "Advance payment guarantee",
    "OTHER": "Other guarantee",
}


@dataclass(frozen=True)
class GuaranteeFacts:
    kind: str
    status: str
    expires_on: date | None


@dataclass(frozen=True)
class PackageFileFacts:
    envelope: str
    position: int
    file_name: str
    file_format: str
    needs_signature: bool
    signed_by: str | None
    signed_on: date | None


@dataclass(frozen=True)
class BidFacts:
    has_closing_deadline: bool
    sections_total: int
    sections_unapproved: int
    clauses_unverified: int
    quotes_recorded: int
    has_decision: bool
    guarantees: tuple[GuaranteeFacts, ...] = ()
    package_files: tuple[PackageFileFacts, ...] = ()
    # None when the person has not entered the rule.
    allowed_formats: tuple[str, ...] | None = None
    required_order: tuple[str, ...] | None = None
    # None when no supplier is chosen with a BID decision.
    supplier_name: str | None = None
    supplier_documents: tuple[DocumentFacts, ...] = ()
    # None when the closing date in the buyer's time zone is not confirmed.
    closing_date: date | None = None


@dataclass(frozen=True)
class ChecklistReason:
    # code is a stable key the UI translates; params fill its placeholders. Values are codes or file names, never prose.
    code: str
    params: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class ChecklistLine:
    key: str
    # Translation key for the line's label.
    label_key: str
    done: bool
    # The reasons keeping an open line open; empty when the line is done.
    reasons: tuple[ChecklistReason, ...] = ()


def _line(key: str, label_key: str, reasons: list[ChecklistReason]) -> ChecklistLine:
    return ChecklistLine(key, label_key, done=not reasons, reasons=tuple(reasons))


def _guarantee_reasons(guarantees: Sequence[GuaranteeFacts], today: date) -> list[ChecklistReason]:
    if not guarantees:
        return [ChecklistReason("no_guarantees")]
    reasons: list[ChecklistReason] = []
    for guarantee in guarantees:
        if guarantee.status != "RECEIVED":
            reasons.append(ChecklistReason("guarantee_status", {"kind": guarantee.kind, "status": guarantee.status}))
        elif guarantee.expires_on is None:
            reasons.append(ChecklistReason("guarantee_no_expiry", {"kind": guarantee.kind}))
        elif guarantee.expires_on < today:
            reasons.append(
                ChecklistReason("guarantee_expired", {"kind": guarantee.kind, "date": guarantee.expires_on.isoformat()})
            )
    return reasons


def _signature_reasons(files: Sequence[PackageFileFacts]) -> list[ChecklistReason]:
    if not files:
        return [ChecklistReason("no_package_files")]
    return [
        ChecklistReason("needs_signature", {"file": f.file_name})
        for f in files
        if f.needs_signature and not (f.signed_by and f.signed_on)
    ]


def _format_line(facts: BidFacts) -> ChecklistLine:
    key, label_key = "formats_allowed", "bidFile.check.formats_allowed"
    if facts.allowed_formats is None:
        return _line(key, label_key, [ChecklistReason("formats_not_recorded")])
    if not facts.package_files:
        return _line(key, label_key, [ChecklistReason("no_package_files")])
    allowed = set(facts.allowed_formats)
    return _line(
        key,
        label_key,
        [
            ChecklistReason("format_not_allowed", {"file": f.file_name, "format": f.file_format})
            for f in facts.package_files
            if f.file_format not in allowed
        ],
    )


def _order_line(facts: BidFacts) -> ChecklistLine:
    key, label_key = "order_followed", "bidFile.check.order_followed"
    if facts.required_order is None:
        return _line(key, label_key, [ChecklistReason("order_not_recorded")])
    if not facts.package_files:
        return _line(key, label_key, [ChecklistReason("no_package_files")])
    index = {name: position for position, name in enumerate(facts.required_order)}
    reasons: list[ChecklistReason] = []
    for envelope in ENVELOPES:
        in_envelope = sorted(
            (f for f in facts.package_files if f.envelope == envelope and f.file_name in index),
            key=lambda f: f.position,
        )
        furthest: PackageFileFacts | None = None
        for current in in_envelope:
            if furthest is None or index[current.file_name] > index[furthest.file_name]:
                furthest = current
            elif index[current.file_name] < index[furthest.file_name]:
                reasons.append(ChecklistReason("order_before", {"file": current.file_name, "before": furthest.file_name}))
    return _line(key, label_key, reasons)


def _certificate_line(facts: BidFacts) -> ChecklistLine:
    key, label_key = "certificates_valid", "bidFile.check.certificates_valid"
    if facts.supplier_name is None:
        return _line(key, label_key, [ChecklistReason("no_supplier")])
    if facts.closing_date is None:
        return _line(key, label_key, [ChecklistReason("closing_not_confirmed")])
    if not facts.supplier_documents:
        return _line(key, label_key, [ChecklistReason("no_certificates", {"supplier": facts.supplier_name})])
    reasons: list[ChecklistReason] = []
    for document in facts.supplier_documents:
        if not document.verified:
            reasons.append(ChecklistReason("certificate_not_verified", {"doc_type": document.doc_type}))
        elif not is_valid(document, document.factory_scope, document.product_scope, facts.closing_date):
            reasons.append(
                ChecklistReason(
                    "certificate_not_valid", {"doc_type": document.doc_type, "date": facts.closing_date.isoformat()}
                )
            )
    return _line(key, label_key, reasons)


def completeness_checklist(facts: BidFacts, today: date) -> tuple[ChecklistLine, ...]:
    """Fixed list of what a complete bid file holds, each line done or open. Order is stable."""
    return (
        _line(
            "deadline_published",
            "bidFile.check.deadline_published",
            [] if facts.has_closing_deadline else [ChecklistReason("no_closing_deadline")],
        ),
        _line(
            "sections_approved",
            "bidFile.check.sections_approved",
            []
            if facts.sections_total > 0 and facts.sections_unapproved == 0
            else [ChecklistReason("sections_open", {"count": str(facts.sections_unapproved)})],
        ),
        _line(
            "clauses_verified",
            "bidFile.check.clauses_verified",
            [] if facts.clauses_unverified == 0 else [ChecklistReason("clauses_open", {"count": str(facts.clauses_unverified)})],
        ),
        _line(
            "quote_recorded",
            "bidFile.check.quote_recorded",
            [] if facts.quotes_recorded > 0 else [ChecklistReason("no_quotes")],
        ),
        _line(
            "decision_recorded",
            "bidFile.check.decision_recorded",
            [] if facts.has_decision else [ChecklistReason("no_decision")],
        ),
        _line("guarantees_received", "bidFile.check.guarantees_received", _guarantee_reasons(facts.guarantees, today)),
        _line("files_signed", "bidFile.check.files_signed", _signature_reasons(facts.package_files)),
        _format_line(facts),
        _order_line(facts),
        _certificate_line(facts),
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
class PriceLine:
    """A price from a recorded quote, shown only with its basis and currency."""

    supplier_name: str
    unit_price: Decimal
    quantity: Decimal
    currency: str
    basis: str
    quote_ref: str | None


def envelope_of(clause: ClauseFacts) -> str:
    """Forms go to buyer forms; otherwise the clause's topic (TECHNICAL or FINANCIAL), else administrative."""
    if clause_role(clause) == "required_forms":
        return "BUYER_FORMS"
    if clause.category == "TECHNICAL":
        return "TECHNICAL"
    if clause.category == "FINANCIAL":
        return "FINANCIAL"
    return "ADMINISTRATIVE"


def _envelope_text(envelope: str, clauses: Sequence[ClauseFacts], prices: Sequence[PriceLine]) -> str:
    lines = [
        f"DRAFT: {ENVELOPE_LABELS[envelope]}. Built from the tender's clauses with no generated wording. "
        "Each heading needs the bidder's own response. The quoted lines are the buyer's text, copied verbatim with their source."
    ]
    if envelope == "FINANCIAL":
        lines += ["", "## Prices from recorded quotes"]
        if not prices:
            lines.append("[to be provided: supplier quote]")
        for price in prices:
            ref = price.quote_ref or "[to be provided: quote reference]"
            lines.append(
                f"- {price.supplier_name}: unit price {price.unit_price} {price.currency}, "
                f"quantity {price.quantity}, basis {price.basis}, quote reference {ref}"
            )
    if not clauses:
        lines += ["", "No clauses recorded for this envelope yet."]
    for clause in clauses:
        lines.append(f"- {clause.clause_ref} (p.{clause.page_number}): {clause.requirement_text}")
        lines.append(f'  Source: "{clause.verbatim_quote}"')
        lines.append(f"  Response: [to be provided: bidder response to clause {clause.clause_ref}]")
    lines += ["", "Signature: [to be provided: authorised signatory]", "Date: [to be provided: date of submission]"]
    return "\n".join(lines)


def draft_envelopes(clauses: Sequence[ClauseFacts], prices: Sequence[PriceLine]) -> dict[str, str]:
    """One draft per envelope. A value not recorded becomes a [to be provided] placeholder; nothing is invented."""
    grouped: dict[str, list[ClauseFacts]] = {envelope: [] for envelope in ENVELOPES}
    for clause in sorted(clauses, key=lambda c: (c.page_number, c.clause_ref)):
        grouped[envelope_of(clause)].append(clause)
    return {
        envelope: _envelope_text(envelope, grouped[envelope], prices if envelope == "FINANCIAL" else ())
        for envelope in ENVELOPES
    }
