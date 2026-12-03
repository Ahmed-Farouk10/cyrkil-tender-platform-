from datetime import date
from decimal import Decimal

from app.modules.bid_file.rules import (
    BidFacts,
    DRAFT_HEADER,
    QuoteFacts,
    SkeletonClause,
    completeness_checklist,
    draft_skeleton,
    rank_quotes,
)

TODAY = date(2026, 6, 1)


def _facts(**overrides: object) -> BidFacts:
    base = {
        "has_closing_deadline": True,
        "sections_total": 2,
        "sections_unapproved": 0,
        "clauses_unverified": 0,
        "quotes_recorded": 1,
        "has_decision": True,
    }
    base.update(overrides)
    return BidFacts(**base)  # type: ignore[arg-type]


def _done(facts: BidFacts) -> dict[str, bool]:
    return {line.key: line.done for line in completeness_checklist(facts)}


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
    assert done == {
        "deadline_published": False,
        "sections_approved": False,
        "clauses_verified": False,
        "quote_recorded": False,
        "decision_recorded": False,
    }


def test_no_sections_is_not_the_same_as_all_approved() -> None:
    assert _done(_facts(sections_total=0, sections_unapproved=0))["sections_approved"] is False


def test_checklist_order_is_fixed() -> None:
    assert [line.key for line in completeness_checklist(_facts())] == [
        "deadline_published",
        "sections_approved",
        "clauses_verified",
        "quote_recorded",
        "decision_recorded",
    ]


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


def _clause(ref: str, page: int, category: str, text: str = "Requirement", quote: str = "Quote") -> SkeletonClause:
    return SkeletonClause(
        clause_ref=ref,
        page_number=page,
        category=category,
        requirement_text=text,
        verbatim_quote=quote,
    )


def test_skeleton_with_no_clauses_is_just_the_header() -> None:
    assert draft_skeleton([]) == DRAFT_HEADER


def test_skeleton_groups_by_category_and_orders_by_page() -> None:
    text = draft_skeleton(
        [
            _clause("4.2", 14, "TECHNICAL", quote="Second"),
            _clause("1.1", 3, "CERTIFICATION", quote="Certificate"),
            _clause("4.1", 9, "TECHNICAL", quote="First"),
        ]
    )
    assert text.index("## CERTIFICATION") < text.index("## TECHNICAL")
    assert text.index('Source: "First"') < text.index('Source: "Second"')


def test_skeleton_quotes_source_text_verbatim_and_leaves_response_open() -> None:
    text = draft_skeleton([_clause("4.1", 9, "TECHNICAL", text="Provide ISO 9001", quote="Provide ISO 9001 certificate")])
    assert "- 4.1 (p.9): Provide ISO 9001" in text
    assert 'Source: "Provide ISO 9001 certificate"' in text
    assert "Response: [to write]" in text
