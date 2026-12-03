"""Supplier qualification rules: validity per factory and product, documents status, expiry alerts, consortium coverage."""

from datetime import UTC, date, datetime

from app.modules.supplier_qualification.rules import (
    DocumentFacts,
    ItemRequirement,
    consortium_coverage,
    documents_status,
    expiry_alert_times,
    is_valid,
    normalize_scope,
    supplier_profile,
)

TODAY = date(2026, 12, 3)


def _doc(
    doc_type: str = "ISO 9001",
    factory: str = "Plant A",
    product: str = "HS 8413.70",
    expires: date = date(2027, 6, 1),
    verified: bool = True,
) -> DocumentFacts:
    return DocumentFacts(
        doc_type=doc_type,
        issued_on=date(2025, 6, 1),
        expires_on=expires,
        factory_scope=factory,
        product_scope=product,
        verified=verified,
    )


def test_scope_match_ignores_case_and_spacing() -> None:
    assert normalize_scope("  HS   8413.70 ") == "hs 8413.70"


def test_document_is_valid_only_for_its_factory_and_product_and_before_expiry() -> None:
    doc = _doc()
    assert is_valid(doc, "plant  a", "hs 8413.70", TODAY) is True
    assert is_valid(doc, "Plant B", "HS 8413.70", TODAY) is False
    assert is_valid(doc, "Plant A", "HS 8414.10", TODAY) is False
    assert is_valid(_doc(expires=date(2026, 12, 2)), "Plant A", "HS 8413.70", TODAY) is False


def test_documents_status_is_verified_only_when_every_document_is_verified_and_unexpired() -> None:
    assert documents_status([], TODAY) == "TO_CONFIRM"
    assert documents_status([_doc(), _doc(doc_type="CE")], TODAY) == "VERIFIED"
    assert documents_status([_doc(), _doc(doc_type="CE", verified=False)], TODAY) == "TO_CONFIRM"
    assert documents_status([_doc(expires=date(2026, 12, 1))], TODAY) == "TO_CONFIRM"


def test_expiry_alerts_are_scheduled_only_while_still_ahead() -> None:
    now = datetime(2026, 12, 3, 9, 0, tzinfo=UTC)
    # Expires in 45 days: the 90 and 60 day alerts are already past, only the 30 day one is still ahead.
    alerts = expiry_alert_times(date(2027, 1, 17), now)
    assert [days for days, _ in alerts] == [30]
    assert alerts[0][1] == datetime(2026, 12, 18, 0, 0, tzinfo=UTC)


def test_expiry_alerts_for_a_far_expiry_cover_all_three_thresholds() -> None:
    now = datetime(2026, 12, 3, 9, 0, tzinfo=UTC)
    assert [days for days, _ in expiry_alert_times(date(2028, 1, 1), now)] == [90, 60, 30]


def test_supplier_profile_counts_only_verified_unexpired_documents() -> None:
    profile = supplier_profile(
        "s1",
        "Acme",
        [_doc(), _doc(doc_type="CE", verified=False), _doc(doc_type="FDA", expires=date(2026, 1, 1))],
        TODAY,
    )
    assert profile.products == frozenset({"hs 8413.70"})
    assert profile.certificates == frozenset({"iso 9001"})


def test_consortium_coverage_names_who_covers_each_item_with_every_required_certificate() -> None:
    acme = supplier_profile("s1", "Acme", [_doc(doc_type="ISO 9001")], TODAY)
    beta = supplier_profile(
        "s2", "Beta", [_doc(doc_type="ISO 9001", product="HS 8414.10"), _doc(doc_type="CE", product="HS 8414.10")], TODAY
    )
    requirements = [
        ItemRequirement(item="HS 8413.70", certificates=("ISO 9001",)),
        ItemRequirement(item="HS 8414.10", certificates=("ISO 9001", "CE")),
        ItemRequirement(item="HS 8419.50", certificates=()),
    ]
    rows = {c.item: c for c in consortium_coverage(requirements, [acme, beta])}
    assert rows["HS 8413.70"].covered_by == ("Acme",)
    assert rows["HS 8414.10"].covered_by == ("Beta",)
    assert rows["HS 8414.10"].missing is False
    assert rows["HS 8419.50"].missing is True
