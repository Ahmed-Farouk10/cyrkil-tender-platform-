"""Deterministic supplier qualification: document validity, documents status, expiry alerts, consortium coverage. No I/O."""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

EXPIRY_ALERT_DAYS = (90, 60, 30)

FactStatus = Literal["VERIFIED", "TO_CONFIRM"]


def normalize_scope(text: str) -> str:
    """Scopes match on their words, ignoring case and spacing: 'HS  8413.70' is the same scope as 'hs 8413.70'."""
    return " ".join(text.split()).casefold()


@dataclass(frozen=True)
class DocumentFacts:
    doc_type: str
    issued_on: date
    expires_on: date
    factory_scope: str
    product_scope: str
    verified: bool


def covers(document: DocumentFacts, factory: str, product: str) -> bool:
    return normalize_scope(document.factory_scope) == normalize_scope(factory) and normalize_scope(
        document.product_scope
    ) == normalize_scope(product)


def is_valid(document: DocumentFacts, factory: str, product: str, on: date) -> bool:
    """Valid for this factory and this product on the given day: issued, not yet expired."""
    return covers(document, factory, product) and document.issued_on <= on <= document.expires_on


def documents_status(documents: Iterable[DocumentFacts], on: date) -> FactStatus:
    """VERIFIED only when the file has documents and every one is verified and unexpired."""
    listed = list(documents)
    if not listed:
        return "TO_CONFIRM"
    return "VERIFIED" if all(d.verified and d.expires_on >= on for d in listed) else "TO_CONFIRM"


def expiry_alert_times(expires_on: date, now: datetime) -> list[tuple[int, datetime]]:
    """The 90, 60 and 30 day alerts of one document still ahead of now, each at 00:00 UTC on its day."""
    alerts: list[tuple[int, datetime]] = []
    for days in EXPIRY_ALERT_DAYS:
        at = datetime.combine(expires_on - timedelta(days=days), time(0, 0), tzinfo=UTC)
        if at > now:
            alerts.append((days, at))
    return alerts


@dataclass(frozen=True)
class SupplierProfile:
    """What one supplier can offer: its verified, unexpired products and certificates."""

    supplier_id: str
    name: str
    products: frozenset[str]
    certificates: frozenset[str]


@dataclass(frozen=True)
class ItemRequirement:
    item: str
    certificates: tuple[str, ...]


@dataclass(frozen=True)
class RequirementCoverage:
    item: str
    covered_by: tuple[str, ...]

    @property
    def missing(self) -> bool:
        return not self.covered_by


def supplier_profile(
    supplier_id: str, name: str, documents: Iterable[DocumentFacts], on: date
) -> SupplierProfile:
    """Products and certificates a supplier can be counted on for: verified documents not yet expired."""
    current = [d for d in documents if d.verified and d.expires_on >= on]
    return SupplierProfile(
        supplier_id=supplier_id,
        name=name,
        products=frozenset(normalize_scope(d.product_scope) for d in current),
        certificates=frozenset(normalize_scope(d.doc_type) for d in current),
    )


def consortium_coverage(
    requirements: Iterable[ItemRequirement], partners: Iterable[SupplierProfile]
) -> list[RequirementCoverage]:
    """Who of the chosen partners can supply each item with every certificate it requires."""
    members = list(partners)
    result: list[RequirementCoverage] = []
    for requirement in requirements:
        item = normalize_scope(requirement.item)
        needed = {normalize_scope(code) for code in requirement.certificates}
        covered = tuple(
            sorted(p.name for p in members if item in p.products and needed <= p.certificates)
        )
        result.append(RequirementCoverage(item=requirement.item, covered_by=covered))
    return result
