"""Executive brief rules: the SWOT built from stored facts, the compliance matrix and the input fingerprint. Pure, no I/O.

Every bullet comes from one rule over one stored fact and carries that fact as its citation. Nothing is written freehand,
and no model is called. Thresholds are named constants so the brief can state the method it used.

Two kinds of input reach the rules. Stored facts (the database) are hashed: they decide whether an approved brief is
still current. Browser facts (the source registry, the countries of early signals) only shape bullets; they are never
hashed, so a browser that loads differently cannot flip an approved brief to NEEDS_REAPPROVAL.
"""

import hashlib
import json
import re
import statistics
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from uuid import UUID

# A certificate that lapses within this many days after closing is flagged as a weakness (same 90-day window as
# supplier qualification).
CERT_EXPIRY_WARNING_DAYS = 90
# Version 2 and later of the tender means an addendum has changed the conditions.
FIRST_AMENDED_VERSION = 2
# The buyer must have awarded at least this many similar items (same CPV division) to count as a pattern.
SIMILAR_AWARDS_MIN = 3
# A typical bidder count (median of the similar awards) at or below this means a thin field.
TYPICAL_BIDDERS_MAX = 3
# Duty above this share of the landed cost of the best-ranked option is a threat.
DUTY_SHARE_LIMIT_PERCENT = 15

METHOD: dict[str, int] = {
    "CERT_EXPIRY_WARNING_DAYS": CERT_EXPIRY_WARNING_DAYS,
    "FIRST_AMENDED_VERSION": FIRST_AMENDED_VERSION,
    "SIMILAR_AWARDS_MIN": SIMILAR_AWARDS_MIN,
    "TYPICAL_BIDDERS_MAX": TYPICAL_BIDDERS_MAX,
    "DUTY_SHARE_LIMIT_PERCENT": DUTY_SHARE_LIMIT_PERCENT,
}

QUADRANTS = ("STRENGTH", "WEAKNESS", "OPPORTUNITY", "THREAT")


@dataclass(frozen=True)
class OpenItem:
    key: str
    label_key: str


@dataclass(frozen=True)
class ClauseFact:
    id: UUID
    clause_ref: str
    page: int
    text: str
    quote: str
    mandatory: bool
    version_id: UUID


@dataclass(frozen=True)
class CertFact:
    id: UUID
    code: str
    expires_on: date


@dataclass(frozen=True)
class QuoteFact:
    id: UUID
    basis: str
    quote_ref: str | None


@dataclass(frozen=True)
class SupplierFact:
    id: UUID
    name: str
    sanctions_status: str
    # Certificates on file for the chosen supplier, and how many of them are not VERIFIED.
    certs_total: int = 0
    certs_unverified: int = 0
    sanctions_screening_id: UUID | None = None


@dataclass(frozen=True)
class AwardFact:
    """A published award for the same buyer and CPV division. Newest first in BriefFacts.similar_awards."""

    id: UUID
    notice_ref: str
    bidders: int | None


@dataclass(frozen=True)
class WinFact:
    """A confirmed WON outcome on another tender. buyer_match is True when the buyer is the same; otherwise the CPV division is."""

    id: UUID
    buyer_match: bool


@dataclass(frozen=True)
class SignalFact:
    """A confirmed signal whose country the browser supplied. Shapes a bullet only; never hashed."""

    review_id: UUID
    signal_id: str
    country: str


@dataclass(frozen=True)
class ClosingMoved:
    version_id: UUID
    original_utc: datetime
    current_utc: datetime


@dataclass(frozen=True)
class OptionFact:
    """One supply option as the shipping ranking gives it. rank is set only for eligible origins with a summable total."""

    option_id: UUID
    label: str
    origin_status: str
    rank: int | None
    landed: Decimal | None
    currency: str | None
    duty: Decimal
    door_to_door_days: int | None


@dataclass(frozen=True)
class CoverageFact:
    """Registry coverage for the tender's country, with the national sources not connected for it. Browser-supplied; never hashed."""

    country: str
    coverage: str
    sources: tuple[str, ...]


@dataclass(frozen=True)
class BriefFacts:
    tender_id: UUID
    version_id: UUID
    version_number: int
    closing_on: date | None
    decision: str | None
    decision_id: UUID | None
    open_items: tuple[OpenItem, ...]
    clauses: tuple[ClauseFact, ...]
    certs: tuple[CertFact, ...]
    quotes: tuple[QuoteFact, ...]
    supplier: SupplierFact | None
    buyer_country: str = ""
    similar_award_division: str = ""
    similar_awards: tuple[AwardFact, ...] = ()
    # Stored: every confirmed World Bank signal, as (review id, signal id). Hashed.
    confirmed_signals: tuple[tuple[UUID, str], ...] = ()
    # Browser-supplied: the subset of confirmed signals whose country the browser gave. Shapes bullets only.
    signals: tuple[SignalFact, ...] = ()
    closing_moved: ClosingMoved | None = None
    options: tuple[OptionFact, ...] = ()
    wins: tuple[WinFact, ...] = ()
    coverage: CoverageFact | None = None


@dataclass
class Compliance:
    clause_id: UUID
    clause_ref: str
    page: int
    requirement: str
    status: str
    evidence: CertFact | None
    stale: bool = False


def validity_date(facts: BriefFacts, today: date) -> date:
    """Certificates are checked on the closing day; today stands in while the closing is not published."""
    return facts.closing_on or today


def _mentions(code: str, text: str) -> bool:
    return re.search(rf"(?<![A-Za-z0-9]){re.escape(code)}(?![A-Za-z0-9])", text, re.IGNORECASE) is not None


def compliance_matrix(facts: BriefFacts, today: date, approved_version_id: UUID | None = None) -> list[Compliance]:
    """One row per mandatory clause. MET when a valid certificate it names is on file; GAP when a certificate it names has
    lapsed; NEEDS_EVIDENCE when it names none. Rows of clauses changed since approval are stale."""
    on = validity_date(facts, today)
    known_codes = {cert.code for cert in facts.certs}
    rows: list[Compliance] = []
    for clause in facts.clauses:
        if not clause.mandatory:
            continue
        named = {code for code in known_codes if _mentions(code, clause.text) or _mentions(code, clause.quote)}
        valid = sorted((c for c in facts.certs if c.code in named and c.expires_on >= on), key=lambda c: c.expires_on)
        if valid:
            status, evidence = "MET", valid[-1]
        elif named:
            status, evidence = "GAP", None
        else:
            status, evidence = "NEEDS_EVIDENCE", None
        stale = approved_version_id is not None and clause.version_id != approved_version_id
        rows.append(Compliance(clause.id, clause.clause_ref, clause.page, clause.text, status, evidence, stale))
    return rows


def _bullet(quadrant: str, code: str, params: dict[str, Any], citation: dict[str, Any], status: str) -> dict[str, Any]:
    return {"quadrant": quadrant, "code": code, "params": params, "citation": citation, "status": status}


def _cite(kind: str, ref_id: UUID | str, label: str, page: int | None = None, quote: str | None = None) -> dict[str, Any]:
    return {"kind": kind, "ref_id": str(ref_id), "label": label, "page": page, "quote": quote}


def build_swot(facts: BriefFacts, today: date) -> list[dict[str, Any]]:
    """Rule bullets in quadrant order. A rule with no supporting fact produces no bullet."""
    bullets: list[dict[str, Any]] = []
    rows = compliance_matrix(facts, today)
    closing = facts.closing_on
    rank1 = next((o for o in facts.options if o.rank == 1), None)

    # Strengths
    for row in rows:
        if row.status == "MET" and row.evidence is not None:
            bullets.append(
                _bullet(
                    "STRENGTH", "STRENGTH_CERT_MET", {"clause_ref": row.clause_ref, "code": row.evidence.code},
                    _cite("CERT", row.evidence.id, row.evidence.code, quote=row.requirement), "VERIFIED",
                )
            )
    for quote in facts.quotes:
        if quote.basis == "CONFIRMED" and quote.quote_ref:
            bullets.append(
                _bullet("STRENGTH", "STRENGTH_CONFIRMED_QUOTE", {"quote_ref": quote.quote_ref}, _cite("QUOTE", quote.id, quote.quote_ref), "VERIFIED")
            )
    if facts.wins:
        # Buyer matches are cited first; the list is sorted that way by the caller.
        buyer_match = any(w.buyer_match for w in facts.wins)
        bullets.append(
            _bullet(
                "STRENGTH", "STRENGTH_WON_BEFORE", {"count": len(facts.wins), "match": "BUYER" if buyer_match else "CPV"},
                _cite("OUTCOME", facts.wins[0].id, "won"), "VERIFIED",
            )
        )
    if rank1 is not None:
        bullets.append(
            _bullet("STRENGTH", "STRENGTH_ELIGIBLE_RANK1", {"option": rank1.label}, _cite("OPTION", rank1.option_id, rank1.label), "VERIFIED")
        )

    # Weaknesses
    for item in facts.open_items:
        bullets.append(
            _bullet("WEAKNESS", "WEAKNESS_OPEN_ITEM", {"item": item.label_key}, _cite("VERSION", facts.version_id, f"v{facts.version_number}"), "VERIFIED")
        )
    for row in rows:
        if row.status == "GAP":
            clause = next(c for c in facts.clauses if c.id == row.clause_id)
            bullets.append(
                _bullet("WEAKNESS", "WEAKNESS_CERT_GAP", {"clause_ref": row.clause_ref}, _cite("CLAUSE", row.clause_id, row.clause_ref, row.page, clause.quote), "VERIFIED")
            )
        if row.status == "MET" and row.evidence is not None and closing is not None:
            days = (row.evidence.expires_on - closing).days
            if days <= CERT_EXPIRY_WARNING_DAYS:
                bullets.append(
                    _bullet(
                        "WEAKNESS", "WEAKNESS_CERT_EXPIRES_SOON", {"code": row.evidence.code, "days": days},
                        _cite("CERT", row.evidence.id, row.evidence.code), "VERIFIED",
                    )
                )
    if facts.supplier is not None and facts.supplier.sanctions_status not in {"CLEAR", "CLEARED"}:
        bullets.append(
            _bullet(
                "WEAKNESS", "WEAKNESS_SUPPLIER_NOT_SCREENED", {"status": facts.supplier.sanctions_status},
                _cite("SOURCE", facts.supplier.sanctions_screening_id or facts.supplier.id, facts.supplier.name), "NEEDS_REVIEW",
            )
        )
    if facts.supplier is not None and facts.supplier.certs_total > 0 and facts.supplier.certs_unverified > 0:
        bullets.append(
            _bullet(
                "WEAKNESS", "WEAKNESS_SUPPLIER_UNVERIFIED",
                {"unverified": facts.supplier.certs_unverified, "total": facts.supplier.certs_total},
                _cite("SOURCE", facts.supplier.id, facts.supplier.name), "NEEDS_REVIEW",
            )
        )
    # The cheapest option in each currency, whatever its origin: if that origin is recorded as not eligible, say so.
    cheapest: dict[str, OptionFact] = {}
    for option in facts.options:
        if option.landed is None or option.currency is None:
            continue
        held = cheapest.get(option.currency)
        if held is None or option.landed < held.landed:
            cheapest[option.currency] = option
    for currency in sorted(cheapest):
        option = cheapest[currency]
        if option.origin_status == "NOT_ELIGIBLE":
            bullets.append(
                _bullet(
                    "WEAKNESS", "WEAKNESS_ORIGIN_NOT_ELIGIBLE", {"option": option.label, "currency": currency},
                    _cite("OPTION", option.option_id, option.label), "VERIFIED",
                )
            )

    # Opportunities
    if len(facts.similar_awards) >= SIMILAR_AWARDS_MIN:
        bidders = [a.bidders for a in facts.similar_awards if a.bidders is not None]
        if bidders and statistics.median(bidders) <= TYPICAL_BIDDERS_MAX:
            latest = facts.similar_awards[0]
            bullets.append(
                _bullet(
                    "OPPORTUNITY", "OPPORTUNITY_REPEAT_BUYER",
                    {"count": len(facts.similar_awards), "bidders": round(statistics.median(bidders), 1), "division": facts.similar_award_division},
                    _cite("AWARD", latest.id, latest.notice_ref), "VERIFIED",
                )
            )
    for signal in facts.signals:
        if facts.buyer_country and signal.country == facts.buyer_country:
            bullets.append(
                _bullet(
                    "OPPORTUNITY", "OPPORTUNITY_SIGNAL_SAME_COUNTRY", {"signal_id": signal.signal_id, "country": signal.country},
                    _cite("SIGNAL", signal.review_id, signal.signal_id), "VERIFIED",
                )
            )
    moved = facts.closing_moved
    if moved is not None and moved.current_utc > moved.original_utc:
        days = max(1, (moved.current_utc - moved.original_utc).days)
        bullets.append(
            _bullet("OPPORTUNITY", "OPPORTUNITY_DEADLINE_EXTENDED", {"days": days}, _cite("VERSION", moved.version_id, "closing date"), "VERIFIED")
        )

    # Threats
    if facts.version_number >= FIRST_AMENDED_VERSION:
        bullets.append(
            _bullet("THREAT", "THREAT_ADDENDUM_CHANGED", {"version": facts.version_number}, _cite("VERSION", facts.version_id, f"v{facts.version_number}"), "VERIFIED")
        )
    if rank1 is not None and rank1.landed is not None and rank1.landed > 0 and rank1.duty * 100 > DUTY_SHARE_LIMIT_PERCENT * rank1.landed:
        share = (rank1.duty * 100 / rank1.landed).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
        bullets.append(
            _bullet(
                "THREAT", "THREAT_DUTY_SHARE",
                {"share": str(share), "limit": DUTY_SHARE_LIMIT_PERCENT, "option": rank1.label, "currency": rank1.currency},
                _cite("OPTION", rank1.option_id, rank1.label), "VERIFIED",
            )
        )
    if rank1 is not None and rank1.door_to_door_days is not None and closing is not None:
        days_left = (closing - today).days
        if days_left < rank1.door_to_door_days:
            bullets.append(
                _bullet(
                    "THREAT", "THREAT_LEAD_TIME_EXCEEDS_CLOSING",
                    {"days_left": days_left, "lead_days": rank1.door_to_door_days, "option": rank1.label},
                    _cite("OPTION", rank1.option_id, rank1.label), "VERIFIED",
                )
            )
    coverage = facts.coverage
    if coverage is not None and coverage.coverage == "NONE" and coverage.sources:
        bullets.append(
            _bullet(
                "THREAT", "THREAT_SOURCE_NOT_CONNECTED", {"country": coverage.country, "sources": ", ".join(coverage.sources)},
                _cite("SOURCE", f"registry:{coverage.country}", coverage.country), "VERIFIED",
            )
        )
    return bullets


def input_hash(payload: dict[str, Any]) -> str:
    """SHA-256 of the canonical JSON of every stored input the brief uses. Any change to one of them changes the hash."""
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def facts_payload(facts: BriefFacts, hidden: list[dict[str, Any]], added: list[dict[str, Any]], today: date) -> dict[str, Any]:
    """Every stored fact the brief reads, in a stable form. Browser-supplied values (coverage, signal countries) are left
    out on purpose: they shape bullets, but must never flip an approved brief."""
    moved = facts.closing_moved
    return {
        "tender_id": str(facts.tender_id),
        "version_id": str(facts.version_id),
        "closing_on": facts.closing_on.isoformat() if facts.closing_on else None,
        "validity_on": validity_date(facts, today).isoformat(),
        "decision": facts.decision,
        "decision_id": str(facts.decision_id) if facts.decision_id else None,
        "open_items": [[item.key, item.label_key] for item in facts.open_items],
        "clauses": sorted([str(c.id), c.clause_ref, c.text, c.quote, c.mandatory] for c in facts.clauses),
        "certs": sorted([str(c.id), c.code, c.expires_on.isoformat()] for c in facts.certs),
        "quotes": sorted([str(q.id), q.basis, q.quote_ref] for q in facts.quotes),
        "supplier": (
            [str(facts.supplier.id), facts.supplier.sanctions_status, facts.supplier.certs_total, facts.supplier.certs_unverified]
            + ([str(facts.supplier.sanctions_screening_id)] if facts.supplier.sanctions_screening_id else [])
            if facts.supplier
            else None
        ),
        "buyer_country": facts.buyer_country,
        "similar_awards": [[str(a.id), a.notice_ref, a.bidders] for a in facts.similar_awards],
        "similar_award_division": facts.similar_award_division,
        "confirmed_signals": sorted([str(review), signal] for review, signal in facts.confirmed_signals),
        "closing_moved": [str(moved.version_id), moved.original_utc.isoformat(), moved.current_utc.isoformat()] if moved else None,
        "options": sorted(
            [
                str(o.option_id), o.label, o.origin_status, o.rank,
                str(o.landed) if o.landed is not None else None, o.currency, str(o.duty), o.door_to_door_days,
            ]
            for o in facts.options
        ),
        "wins": sorted([str(w.id), w.buyer_match] for w in facts.wins),
        "hidden": sorted([h["code"], h["ref_id"], h["reason"]] for h in hidden),
        "added": sorted([a["quadrant"], a["text"], a["citation_ref"]] for a in added),
    }
