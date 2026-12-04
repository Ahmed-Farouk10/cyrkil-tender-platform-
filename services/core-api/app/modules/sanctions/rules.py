"""Deterministic name matching with source coverage and freshness."""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
import re
from typing import Literal

from app.modules.organisations.rules import LEGAL_SUFFIXES, normalize_name as normalize_company_name
from app.modules.sanctions.schemas import ListName, Match, Screening

LISTS: tuple[ListName, ...] = ("OFAC_SDN", "UN", "EU")
MAX_AGE = timedelta(days=3)
_DOTTED_SUFFIX = re.compile(r"(?<=\s)(?:[a-z]\.\s*)+[a-z]\.?\s*$", re.IGNORECASE)


@dataclass(frozen=True)
class Entry:
    entry_id: str
    name: str
    aliases: tuple[str, ...]
    kind: Literal["individual", "entity"]
    country: str | None
    program: str
    listed_on: date | None = None


def normalize_name(name: str) -> str:
    dotted = _DOTTED_SUFFIX.search(name)
    if dotted and re.sub(r"[.\s]", "", dotted[0]).casefold() in LEGAL_SUFFIXES:
        name = name[:dotted.start()]
    return normalize_company_name(name)


def is_stale(fetched_at: datetime, now: datetime) -> bool:
    return now - fetched_at > MAX_AGE


def screen(
    name: str,
    entries: Iterable[tuple[ListName, Entry]],
    dates: Mapping[ListName, datetime],
    now: datetime,
) -> Screening:
    query = normalize_name(name)
    tokens = set(query.split())
    matches: list[Match] = []
    if tokens:
        for source, entry in entries:
            if source not in dates:
                continue
            score = 0.0
            for candidate in (entry.name, *entry.aliases):
                normalized = normalize_name(candidate)
                if query == normalized:
                    matches.append(Match(list=source, entry_id=entry.entry_id, name=entry.name, score=1, strength="STRONG"))
                    break
                candidate_tokens = set(normalized.split())
                intersection = len(tokens & candidate_tokens)
                union = len(tokens | candidate_tokens)
                if intersection * 10 >= union * 9:
                    score = max(score, intersection / union)
            else:
                if score:
                    matches.append(Match(list=source, entry_id=entry.entry_id, name=entry.name, score=round(score, 4), strength="WEAK"))

    checked = [source for source in LISTS if source in dates]
    stale = [source for source in checked if is_stale(dates[source], now)]
    status = "NEEDS_REVIEW"
    if matches:
        status = "POSSIBLE_MATCH"
    elif tokens and len(stale) < len(checked):
        status = "NO_MATCH_FOUND"
    return Screening(
        status=status,
        lists_checked=checked,
        list_dates=dict(dates),
        stale_lists=stale,
        unavailable_lists=[source for source in LISTS if source not in dates],
        matches=sorted(matches, key=lambda item: (item.strength != "STRONG", -item.score, item.list, item.entry_id)),
    )
