"""Pure company rules: name matching, GLEIF record parsing, the bid outcome suggestion and win rates. No I/O, no SQL."""

from __future__ import annotations

import difflib
import re
import unicodedata
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from app.modules.supplier_qualification.rules import EXPIRY_ALERT_DAYS

# Two names at or above this ratio (after normalising) are a possible match. Below 1.0 it is never VERIFIED.
MATCH_THRESHOLD = 0.92
# Below this many confirmed outcomes a win rate is not shown: one win out of two is not a rate.
MIN_OUTCOMES_FOR_RATE = 3

LEGAL_SUFFIXES = frozenset(
    {
        "sa", "sas", "sarl", "sasu", "sl", "srl", "spa", "ltd", "limited", "llc", "inc", "incorporated", "corp",
        "corporation", "co", "company", "plc", "gmbh", "ag", "bv", "nv", "ab", "oy", "as", "se", "kg", "pte",
    }
)
_LEADING_ARTICLES = frozenset({"the", "le", "la", "les"})
_WORD = re.compile(r"[^\W_]+")

KINDS = ("OWN", "SUPPLIER", "PARTNER", "BUYER", "COMPETITOR")
LINKED_KINDS = {"SUPPLIER": "supplier_id", "PARTNER": "partner_id", "BUYER": "buyer_id"}
FACT_KINDS = (
    "LEGAL_NAME", "LEI", "REGISTRY_NUMBER", "COUNTRY", "ADDRESS", "ENTITY_STATUS", "REGISTRATION_STATUS",
    "RENEWAL_DATE", "CERTIFICATE", "PAST_AWARD", "CAPACITY", "DOCUMENT", "OTHER",
)
OUTCOMES = ("WON", "LOST", "NO_AWARD")


def normalize_name(name: str) -> str:
    """Casefold, drop accents and punctuation, drop a leading article and trailing legal suffixes."""
    folded = unicodedata.normalize("NFKD", name)
    folded = "".join(char for char in folded if not unicodedata.combining(char)).casefold()
    words = _WORD.findall(folded)
    if words and words[0] in _LEADING_ARTICLES:
        words = words[1:]
    while words and words[-1] in LEGAL_SUFFIXES:
        words.pop()
    return " ".join(words)


@dataclass(frozen=True)
class NameMatch:
    kind: str  # "EXACT" (normalised names equal) or "POSSIBLE" (similar, not equal)
    score: float


def match_name(candidate: str, reference: str) -> NameMatch | None:
    left, right = normalize_name(candidate), normalize_name(reference)
    if not left or not right:
        return None
    if left == right:
        return NameMatch("EXACT", 1.0)
    score = difflib.SequenceMatcher(None, left, right).ratio()
    return NameMatch("POSSIBLE", round(score, 4)) if score >= MATCH_THRESHOLD else None


def best_name_match(names: Sequence[str], candidate: str) -> tuple[str, NameMatch] | None:
    """The name in `names` that matches `candidate` best: an exact match beats a possible one."""
    matches = [(name, match) for name in names if (match := match_name(name, candidate)) is not None]
    if not matches:
        return None
    return max(matches, key=lambda pair: (pair[1].kind == "EXACT", pair[1].score))


@dataclass(frozen=True)
class OutcomeSuggestion:
    outcome: str
    match_kind: str | None
    matched_name: str | None


def suggest_outcome(winner_name: str | None, own_names: Sequence[str]) -> OutcomeSuggestion:
    """WON when the award's winner is us, LOST when someone else won, NO_AWARD when no winner is recorded."""
    if not winner_name or not winner_name.strip():
        return OutcomeSuggestion("NO_AWARD", None, None)
    hit = best_name_match(own_names, winner_name)
    if hit is None:
        return OutcomeSuggestion("LOST", None, None)
    matched_name, match = hit
    return OutcomeSuggestion("WON", match.kind, matched_name)


@dataclass(frozen=True)
class ConfirmedOutcome:
    buyer: str
    cpv_division: str
    country: str
    outcome: str


@dataclass(frozen=True)
class WinRate:
    key: str
    wins: int
    confirmed: int
    rate: Decimal | None  # None when there are fewer than MIN_OUTCOMES_FOR_RATE wins plus losses


def win_rates(outcomes: Iterable[ConfirmedOutcome], dimension: str) -> list[WinRate]:
    """Wins divided by wins plus losses, per buyer, CPV division or country. Most-confirmed first.

    NO_AWARD is neither a win nor a loss, so it is left out of the rate and of the counts.
    """
    counts: dict[str, list[int]] = {}
    for item in outcomes:
        if item.outcome not in ("WON", "LOST"):
            continue
        key = {"buyer": item.buyer, "cpv_division": item.cpv_division, "country": item.country}[dimension]
        tally = counts.setdefault(key, [0, 0])
        tally[1] += 1
        if item.outcome == "WON":
            tally[0] += 1
    rows = []
    for key, (wins, confirmed) in counts.items():
        rate = None
        if confirmed >= MIN_OUTCOMES_FOR_RATE:
            rate = (Decimal(wins) / Decimal(confirmed)).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        rows.append(WinRate(key=key, wins=wins, confirmed=confirmed, rate=rate))
    return sorted(rows, key=lambda row: (-row.confirmed, row.key))


def expiry_state(expires_on: date, today: date) -> str:
    """Same windows as supplier qualification: expired, expiring within the longest alert window, or valid."""
    if expires_on < today:
        return "EXPIRED"
    if (expires_on - today).days <= max(EXPIRY_ALERT_DAYS):
        return "EXPIRING_SOON"
    return "VALID"


GLEIF_HOST = "api.gleif.org"
GLEIF_SEARCH_URL = f"https://{GLEIF_HOST}/api/v1/fuzzycompletions"
_LEI = re.compile(r"^[A-Z0-9]{20}$")


class GleifRecordError(ValueError):
    """The record has no usable LEI, so nothing from it can be stored."""


@dataclass(frozen=True)
class RegistryFact:
    kind: str
    value: str
    source_url: str


@dataclass(frozen=True)
class GleifCandidate:
    lei: str
    name: str


def is_lei(value: str) -> bool:
    return bool(_LEI.match(value))


def record_url(lei: str) -> str:
    if not is_lei(lei):
        raise ValueError("not an LEI")
    return f"https://{GLEIF_HOST}/api/v1/lei-records/{lei}"


def parse_fuzzy_completions(payload: dict[str, Any]) -> list[GleifCandidate]:
    """Name matches from GLEIF's search, one per LEI, in the order GLEIF returned them."""
    seen: set[str] = set()
    candidates: list[GleifCandidate] = []
    for item in payload.get("data") or []:
        name = ((item.get("attributes") or {}).get("value") or "").strip()
        lei = (((item.get("relationships") or {}).get("lei-records") or {}).get("data") or {}).get("id")
        if not name or not isinstance(lei, str) or not is_lei(lei) or lei in seen:
            continue
        seen.add(lei)
        candidates.append(GleifCandidate(lei=lei, name=name))
    return candidates


def _format_address(address: dict[str, Any]) -> str:
    parts = [str(line).strip() for line in address.get("addressLines") or [] if str(line).strip()]
    locality = " ".join(part for part in (address.get("postalCode"), address.get("city")) if part)
    parts += [part for part in (locality, address.get("country")) if part]
    return ", ".join(parts)


def parse_gleif_record(payload: dict[str, Any]) -> list[RegistryFact]:
    """Facts from one GLEIF lei-record. Missing fields are left out, never guessed.

    The renewal date is the date part of GLEIF's UTC timestamp.
    """
    attributes = (payload.get("data") or {}).get("attributes") or {}
    lei = attributes.get("lei")
    if not isinstance(lei, str) or not is_lei(lei):
        raise GleifRecordError("the record has no valid LEI")
    url = record_url(lei)
    entity = attributes.get("entity") or {}
    registration = attributes.get("registration") or {}
    address = entity.get("legalAddress") or {}
    renewal = registration.get("nextRenewalDate") or ""
    values = [
        ("LEGAL_NAME", (entity.get("legalName") or {}).get("name")),
        ("LEI", lei),
        ("REGISTRY_NUMBER", entity.get("registeredAs")),
        ("COUNTRY", address.get("country")),
        ("ADDRESS", _format_address(address)),
        ("ENTITY_STATUS", entity.get("status")),
        ("REGISTRATION_STATUS", registration.get("status")),
        ("RENEWAL_DATE", renewal[:10] if re.match(r"^\d{4}-\d{2}-\d{2}", renewal) else None),
    ]
    return [RegistryFact(kind, str(value).strip(), url) for kind, value in values if value and str(value).strip()]
