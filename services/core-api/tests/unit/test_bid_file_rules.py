import re
from datetime import date
from decimal import Decimal

from app.modules.bid_file.rules import (
    ENVELOPES,
    BidFacts,
    ChecklistLine,
    ChecklistReason,
    ClauseFacts,
    GuaranteeFacts,
    PackageFileFacts,
    PriceLine,
    QuoteFacts,
    completeness_checklist,
    draft_envelopes,
    rank_quotes,
)
from app.modules.supplier_qualification.rules import DocumentFacts

TODAY = date(2026, 6, 1)
CLOSING = date(2026, 7, 1)


def _facts(**overrides: object) -> BidFacts:
    base: dict[str, object] = {
        "has_closing_deadline": True,
        "sections_total": 2,
        "sections_unapproved": 0,
        "clauses_unverified": 0,
        "quotes_recorded": 1,
        "has_decision": True,
        "guarantees": (GuaranteeFacts("BID_BOND", "RECEIVED", date(2026, 12, 31)),),
        "package_files": (PackageFileFacts("TECHNICAL", 1, "offer.pdf", "pdf", False, None, None),),
        "allowed_formats": ("pdf",),
        "required_order": ("offer.pdf",),
        "supplier_name": "Acme",
        "supplier_documents": (DocumentFacts("ISO 9001", date(2025, 1, 1), date(2027, 1, 1), "Plant A", "Pumps", True),),
        "closing_date": CLOSING,
    }
    base.update(overrides)
    return BidFacts(**base)  # type: ignore[arg-type]


def _lines(facts: BidFacts, today: date = TODAY) -> dict[str, ChecklistLine]:
    return {line.key: line for line in completeness_checklist(facts, today)}


def _done(facts: BidFacts) -> dict[str, bool]:
    return {key: line.done for key, line in _lines(facts).items()}


def test_checklist_is_all_done_when_every_fact_is_in_place() -> None:
    assert all(_done(_facts()).values())


def test_checklist_reports_each_open_fact_separately() -> None:
    done = _done(
        _facts(
            has_closing_deadline=False,
            sections_unapproved=1,
            clauses_unverified=3,
            quotes_recorded=0,
            has_decision=False,
        )
    )
    assert {key: done[key] for key in ("deadline_published", "sections_approved", "clauses_verified", "quote_recorded", "decision_recorded")} == {
        "deadline_published": False,
        "sections_approved": False,
        "clauses_verified": False,
        "quote_recorded": False,
        "decision_recorded": False,
    }


def test_no_sections_is_not_the_same_as_all_approved() -> None:
    assert _done(_facts(sections_total=0, sections_unapproved=0))["sections_approved"] is False


def test_checklist_order_is_fixed() -> None:
    assert [line.key for line in completeness_checklist(_facts(), TODAY)] == [
        "deadline_published",
        "sections_approved",
        "clauses_verified",
        "quote_recorded",
        "decision_recorded",
        "guarantees_received",
        "files_signed",
        "formats_allowed",
        "order_followed",
        "certificates_valid",
    ]


def test_every_line_has_a_translation_key_for_its_label() -> None:
    assert all(line.label_key.startswith("bidFile.check.") for line in completeness_checklist(_facts(), TODAY))


def test_done_line_has_no_reasons() -> None:
    assert _lines(_facts())["guarantees_received"].reasons == ()


def test_guarantee_still_required_is_open_and_named() -> None:
    line = _lines(_facts(guarantees=(GuaranteeFacts("PERFORMANCE", "REQUESTED", date(2026, 12, 31)),)))["guarantees_received"]
    assert line.done is False
    assert line.reasons == (ChecklistReason("guarantee_status", {"kind": "PERFORMANCE", "status": "REQUESTED"}),)


def test_expired_guarantee_is_open_with_its_date() -> None:
    line = _lines(_facts(guarantees=(GuaranteeFacts("BID_BOND", "RECEIVED", date(2026, 5, 31)),)))["guarantees_received"]
    assert line.reasons == (ChecklistReason("guarantee_expired", {"kind": "BID_BOND", "date": "2026-05-31"}),)


def test_guarantee_without_expiry_date_is_open_not_assumed_valid() -> None:
    line = _lines(_facts(guarantees=(GuaranteeFacts("BID_BOND", "RECEIVED", None),)))["guarantees_received"]
    assert line.reasons == (ChecklistReason("guarantee_no_expiry", {"kind": "BID_BOND"}),)


def test_no_guarantee_recorded_is_open() -> None:
    line = _lines(_facts(guarantees=()))["guarantees_received"]
    assert line.done is False
    assert line.reasons == (ChecklistReason("no_guarantees"),)


def test_unsigned_file_that_needs_a_signature_is_named() -> None:
    files = (PackageFileFacts("FINANCIAL", 1, "form-7.pdf", "pdf", True, None, None),)
    line = _lines(_facts(package_files=files, required_order=None))["files_signed"]
    assert line.done is False
    assert line.reasons == (ChecklistReason("needs_signature", {"file": "form-7.pdf"}),)


def test_signed_file_is_done() -> None:
    files = (PackageFileFacts("FINANCIAL", 1, "form-7.pdf", "pdf", True, "A. Buyer", date(2026, 5, 2)),)
    assert _lines(_facts(package_files=files))["files_signed"].done is True


def test_format_outside_allowed_list_names_the_file() -> None:
    files = (PackageFileFacts("TECHNICAL", 1, "price.xlsx", "xlsx", False, None, None),)
    line = _lines(_facts(package_files=files, allowed_formats=("pdf",)))["formats_allowed"]
    assert line.reasons == (ChecklistReason("format_not_allowed", {"file": "price.xlsx", "format": "xlsx"}),)


def test_null_allowed_formats_shows_as_not_recorded() -> None:
    line = _lines(_facts(allowed_formats=None))["formats_allowed"]
    assert line.reasons == (ChecklistReason("formats_not_recorded"),)
    assert line.done is False


def test_file_order_is_checked_inside_each_envelope_only() -> None:
    files = (
        PackageFileFacts("TECHNICAL", 1, "b.pdf", "pdf", False, None, None),
        PackageFileFacts("FINANCIAL", 1, "a.pdf", "pdf", False, None, None),
    )
    line = _lines(_facts(package_files=files, required_order=("a.pdf", "b.pdf"), allowed_formats=("pdf",)))["order_followed"]
    assert line.done is True


def test_file_out_of_required_order_in_one_envelope_is_named() -> None:
    files = (
        PackageFileFacts("TECHNICAL", 1, "b.pdf", "pdf", False, None, None),
        PackageFileFacts("TECHNICAL", 2, "a.pdf", "pdf", False, None, None),
    )
    line = _lines(_facts(package_files=files, required_order=("a.pdf", "b.pdf")))["order_followed"]
    assert line.reasons == (ChecklistReason("order_before", {"file": "a.pdf", "before": "b.pdf"}),)


def test_null_required_order_shows_as_not_recorded() -> None:
    line = _lines(_facts(required_order=None))["order_followed"]
    assert line.reasons == (ChecklistReason("order_not_recorded"),)
    assert line.done is False


def test_no_supplier_chosen_shows_as_that_reason() -> None:
    line = _lines(_facts(supplier_name=None, supplier_documents=()))["certificates_valid"]
    assert line.reasons == (ChecklistReason("no_supplier"),)
    assert line.done is False


def test_certificate_expiring_before_closing_is_named() -> None:
    expired = DocumentFacts("ISO 9001", date(2025, 1, 1), date(2026, 6, 30), "Plant A", "Pumps", True)
    line = _lines(_facts(supplier_documents=(expired,)))["certificates_valid"]
    assert line.reasons == (ChecklistReason("certificate_not_valid", {"doc_type": "ISO 9001", "date": CLOSING.isoformat()}),)


def test_unverified_certificate_is_open() -> None:
    unverified = DocumentFacts("ISO 9001", date(2025, 1, 1), date(2027, 1, 1), "Plant A", "Pumps", False)
    assert _lines(_facts(supplier_documents=(unverified,)))["certificates_valid"].reasons == (
        ChecklistReason("certificate_not_verified", {"doc_type": "ISO 9001"}),
    )


def test_certificate_check_needs_a_published_closing_date() -> None:
    line = _lines(_facts(closing_date=None))["certificates_valid"]
    assert line.reasons == (ChecklistReason("closing_not_confirmed"),)


def test_chosen_supplier_without_certificates_is_open() -> None:
    line = _lines(_facts(supplier_documents=()))["certificates_valid"]
    assert line.reasons == (ChecklistReason("no_certificates", {"supplier": "Acme"}),)


def _quote(quote_id: str, currency: str, price: str, quantity: str = "1", valid_until: date = date(2026, 12, 31)) -> QuoteFacts:
    return QuoteFacts(
        quote_id=quote_id,
        currency=currency,
        unit_price=Decimal(price),
        quantity=Decimal(quantity),
        valid_until=valid_until,
    )


def _by_id(rows: list) -> dict[str, object]:
    return {row.quote_id: row for row in rows}


def test_quotes_are_ranked_cheapest_first_in_base_currency() -> None:
    rows = _by_id(
        rank_quotes(
            [_quote("a", "USD", "10", "100"), _quote("b", "EUR", "8", "100")],
            {"EUR": Decimal("1"), "USD": Decimal("0.9")},
            TODAY,
        )
    )
    assert rows["a"].goods_value_base == Decimal("900.0000")
    assert rows["b"].goods_value_base == Decimal("800.0000")
    assert (rows["b"].rank, rows["a"].rank) == (1, 2)


def test_ties_are_broken_by_quote_id_so_ranking_is_stable() -> None:
    rows = _by_id(rank_quotes([_quote("z", "EUR", "5"), _quote("a", "EUR", "5")], {"EUR": Decimal("1")}, TODAY))
    assert (rows["a"].rank, rows["z"].rank) == (1, 2)


def test_expired_quote_keeps_its_value_but_is_not_ranked() -> None:
    row = _by_id(
        rank_quotes([_quote("old", "EUR", "1", valid_until=date(2026, 5, 31))], {"EUR": Decimal("1")}, TODAY)
    )["old"]
    assert row.expired is True
    assert row.rank is None
    assert row.goods_value_base == Decimal("1.0000")


def test_quote_without_a_rate_is_listed_but_not_ranked() -> None:
    row = _by_id(rank_quotes([_quote("gbp", "GBP", "3")], {"EUR": Decimal("1")}, TODAY))["gbp"]
    assert row.goods_value_base is None
    assert row.rank is None


def test_zero_or_negative_rate_counts_as_no_rate() -> None:
    row = _by_id(rank_quotes([_quote("usd", "USD", "3")], {"USD": Decimal("0")}, TODAY))["usd"]
    assert row.goods_value_base is None
    assert row.rank is None


def test_value_is_rounded_half_up_to_four_places() -> None:
    row = _by_id(rank_quotes([_quote("r", "EUR", "0.00005")], {"EUR": Decimal("1")}, TODAY))["r"]
    assert row.goods_value_base == Decimal("0.0001")


def test_empty_input_gives_empty_ranking() -> None:
    assert rank_quotes([], {"EUR": Decimal("1")}, TODAY) == []


def _clause(
    ref: str, page: int, category: str, text: str = "Requirement", quote: str = "Quote"
) -> ClauseFacts:
    return ClauseFacts(
        clause_ref=ref,
        page_number=page,
        category=category,
        requirement_text=text,
        verbatim_quote=quote,
        verification_status="VERIFIED",
    )


def _drafts(clauses: list[ClauseFacts], prices: list[PriceLine] | None = None) -> dict[str, str]:
    return draft_envelopes(clauses, prices or [])


def test_there_is_one_draft_per_envelope() -> None:
    assert set(_drafts([])) == set(ENVELOPES)


def test_clauses_land_in_their_envelope_and_forms_in_buyer_forms() -> None:
    drafts = _drafts(
        [
            _clause("4.1", 9, "TECHNICAL", quote="Pumps shall meet ISO 9001"),
            _clause("2.3", 4, "COMPLIANCE", quote="Annex 2: declaration form"),
        ]
    )
    assert "4.1 (p.9)" in drafts["TECHNICAL"]
    assert "2.3 (p.4)" not in drafts["TECHNICAL"]
    assert "2.3 (p.4)" in drafts["BUYER_FORMS"]


def test_skeleton_quotes_source_verbatim_and_leaves_response_open() -> None:
    text = _drafts([_clause("4.1", 9, "TECHNICAL", text="Provide ISO 9001", quote="Provide ISO 9001 certificate")])["TECHNICAL"]
    assert "- 4.1 (p.9): Provide ISO 9001" in text
    assert 'Source: "Provide ISO 9001 certificate"' in text
    assert "Response: [to be provided: bidder response to clause 4.1]" in text


def test_prices_come_only_from_recorded_quotes_with_basis_and_currency() -> None:
    price = PriceLine("Acme", Decimal("12.5000"), Decimal("3.0000"), "EUR", "ESTIMATE", None)
    drafts = _drafts([], [price])
    assert "Acme: unit price 12.5000 EUR, quantity 3.0000, basis ESTIMATE, quote reference [to be provided: quote reference]" in drafts["FINANCIAL"]
    assert "unit price" not in drafts["TECHNICAL"]


def test_financial_envelope_without_quotes_says_so() -> None:
    assert "[to be provided: supplier quote]" in _drafts([])["FINANCIAL"]


def test_no_draft_contains_a_number_absent_from_the_inputs() -> None:
    clauses = [
        _clause("4.1", 9, "TECHNICAL", quote="Pumps shall meet ISO 9001"),
        _clause("2.3", 4, "FINANCIAL", quote="Bid bond of 5000 EUR shall be given"),
        _clause("1.1", 2, "COMPLIANCE", quote="Annex 3: declaration form"),
    ]
    prices = [PriceLine("Acme", Decimal("12.5000"), Decimal("3.0000"), "EUR", "CONFIRMED", "Q-77")]
    inputs = []
    for clause in clauses:
        inputs += [clause.clause_ref, f"p.{clause.page_number}", clause.requirement_text, clause.verbatim_quote]
    for price in prices:
        inputs += [str(price.unit_price), str(price.quantity), price.currency, price.quote_ref or ""]
    allowed = set(re.findall(r"\d+(?:\.\d+)*", " ".join(inputs)))

    used = set()
    for text in _drafts(clauses, prices).values():
        used |= set(re.findall(r"\d+(?:\.\d+)*", text))
    assert used <= allowed
