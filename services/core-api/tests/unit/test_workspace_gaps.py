"""Pure rules and request validation added for the workspace gaps: card split, quote basis, shipping totals, private items."""

from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.modules.bid_file.rules import ClauseFacts, clause_role, split_clauses
from app.modules.bid_file.schemas import RecordQuoteRequest
from app.modules.private_requests.schemas import CreatePrivateTenderRequest, PrivateItemInput
from app.modules.shipping_requirements.rules import (
    CostLineFacts,
    OptionFacts,
    landed_figure,
    rank_options,
)
from app.modules.shipping_requirements.schemas import CreateSupplyOptionRequest


def _clause(ref: str, quote: str, page: int = 1, status: str = "NEEDS_REVIEW") -> ClauseFacts:
    return ClauseFacts(
        clause_ref=ref,
        page_number=page,
        category="TECHNICAL",
        requirement_text=f"text of {ref}",
        verbatim_quote=quote,
        verification_status=status,
    )


# Card split: by the buyer's wording, never by the extractor's topic

def test_split_routes_clauses_by_role_wording() -> None:
    split = split_clauses(
        [
            _clause("M-1", "The supplier shall hold ISO 9001."),
            _clause("E-1", "Price 60 points, technical merit 40 points."),
            _clause("F-1", "Complete the declaration of honour in Annex 3."),
            _clause("O-1", "Delivery to the central warehouse in Lyon."),
        ]
    )
    assert [c.clause_ref for c in split.mandatory_conditions] == ["M-1"]
    assert [c.clause_ref for c in split.evaluation_criteria] == ["E-1"]
    assert [c.clause_ref for c in split.required_forms] == ["F-1"]
    assert [c.clause_ref for c in split.other_requirements] == ["O-1"]


def test_most_specific_role_wins_and_french_is_understood() -> None:
    assert clause_role(_clause("A", "Le candidat doit fournir le formulaire DC1.")) == "required_forms"
    assert clause_role(_clause("B", "Critères de jugement des offres : prix 70 %.")) == "evaluation_criteria"
    assert clause_role(_clause("C", "Une garantie de soumission est obligatoire.")) == "mandatory_conditions"


def test_word_boundaries_avoid_false_matches() -> None:
    assert clause_role(_clause("X", "Information about the performance bond.")) == "other_requirements"


def test_split_passes_stored_status_through_and_orders_by_page() -> None:
    split = split_clauses(
        [_clause("B", "must comply", page=2, status="VERIFIED"), _clause("A", "must comply", page=2), _clause("Z", "must", page=1)]
    )
    assert [(c.clause_ref, c.verification_status) for c in split.mandatory_conditions] == [
        ("Z", "NEEDS_REVIEW"),
        ("A", "NEEDS_REVIEW"),
        ("B", "VERIFIED"),
    ]


# Quote basis

def _quote(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {
        "rfq_id": str(uuid4()),
        "unit_price": "12.5000",
        "quantity": "10",
        "currency": "EUR",
        "incoterm": "FOB",
        "valid_until": date(2030, 1, 1).isoformat(),
    }
    base.update(overrides)
    return base


def test_quote_defaults_to_estimate_without_reference() -> None:
    quote = RecordQuoteRequest.model_validate(_quote())
    assert quote.basis == "ESTIMATE" and quote.quote_ref is None


def test_confirmed_quote_without_reference_is_refused() -> None:
    with pytest.raises(ValidationError):
        RecordQuoteRequest.model_validate(_quote(basis="CONFIRMED"))


def test_confirmed_quote_with_blank_reference_is_refused() -> None:
    with pytest.raises(ValidationError):
        RecordQuoteRequest.model_validate(_quote(basis="CONFIRMED", quote_ref="   "))


def test_confirmed_quote_with_reference_is_accepted_and_stripped() -> None:
    quote = RecordQuoteRequest.model_validate(_quote(basis="CONFIRMED", quote_ref="  Q-2026-17  "))
    assert quote.quote_ref == "Q-2026-17"


# Shipping totals

def test_landed_figure_sums_lines_in_the_option_currency() -> None:
    lines = (CostLineFacts("FREIGHT", Decimal("100")), CostLineFacts("DUTY", Decimal("2.5")))
    figure = landed_figure(lines, "USD")
    assert (figure.amount, figure.currency, figure.reason) == (Decimal("102.5000"), "USD", None)


def test_landed_figure_refuses_lines_in_another_currency() -> None:
    lines = (CostLineFacts("FREIGHT", Decimal("100"), currency="USD"), CostLineFacts("DUTY", Decimal("2"), currency="EUR"))
    figure = landed_figure(lines, "USD")
    assert figure.amount is None and figure.currency is None
    assert figure.reason == {"code": "MIXED_CURRENCY_LINES", "params": {"option_currency": "USD", "other_currencies": ["EUR"]}}


def _option(option_id: str, currency: str, total: str, origin: str = "CN") -> OptionFacts:
    return OptionFacts(
        option_id=option_id,
        origin_country=origin,
        basis="ESTIMATE",
        lines=(CostLineFacts("FREIGHT", Decimal(total)),),
        ship_on=None,
        transit_days=None,
        arrival_on=None,
        currency=currency,
    )


def test_options_are_ranked_only_within_their_own_currency() -> None:
    options = [_option("eur-cheap", "EUR", "100"), _option("usd-cheap", "USD", "50"), _option("eur-dear", "EUR", "200")]
    rows = {r.option_id: r for r in rank_options(options, {"CN": True}, None)}
    assert (rows["eur-cheap"].rank, rows["eur-dear"].rank, rows["usd-cheap"].rank) == (1, 2, 1)
    assert rows["usd-cheap"].landed_total_currency == "USD"


def test_ineligible_origin_is_not_ranked_and_keeps_its_total() -> None:
    row = rank_options([_option("x", "EUR", "10", origin="RU")], {"RU": False}, None)[0]
    assert row.rank is None and row.landed_total == Decimal("10.0000") and row.landed_total_currency == "EUR"


# Private tender items

def test_private_item_needs_a_description() -> None:
    with pytest.raises(ValidationError):
        PrivateItemInput(description="   ")


def test_private_item_quantity_must_be_positive() -> None:
    with pytest.raises(ValidationError):
        PrivateItemInput(description="Motor", quantity=Decimal("0"))


def test_private_item_quantity_keeps_four_decimal_places_at_most() -> None:
    with pytest.raises(ValidationError):
        PrivateItemInput(description="Motor", quantity=Decimal("1.00001"))


def test_private_item_blank_unit_becomes_none() -> None:
    item = PrivateItemInput(description=" Motor ", quantity=None, unit="   ")
    assert item.description == "Motor" and item.unit is None and item.quantity is None


def _private(items: list[dict[str, object]]) -> dict[str, object]:
    return {
        "title": "Pumps for the pilot plant",
        "buyer_name": "Regional water board",
        "buyer_country": "FR",
        "sector_code": next(iter(_sector_codes())),
        "items": items,
    }


def _sector_codes() -> list[str]:
    from app.modules.tenders.sectors import SECTORS

    return list(SECTORS)


def test_private_tender_accepts_up_to_200_items() -> None:
    ok = CreatePrivateTenderRequest.model_validate(_private([{"description": f"Item {i}"} for i in range(200)]))
    assert len(ok.items) == 200


def test_private_tender_refuses_more_than_200_items() -> None:
    with pytest.raises(ValidationError):
        CreatePrivateTenderRequest.model_validate(_private([{"description": f"Item {i}"} for i in range(201)]))


def test_private_tender_items_default_to_none() -> None:
    assert CreatePrivateTenderRequest.model_validate(_private([])).items == []


# Shipping option basis

def test_confirmed_supply_option_without_quote_ref_is_refused() -> None:
    with pytest.raises(ValidationError):
        CreateSupplyOptionRequest(label="Pallet", origin_country="CN", currency="USD", basis="CONFIRMED")


def test_confirmed_supply_option_with_quote_ref_is_accepted() -> None:
    option = CreateSupplyOptionRequest(
        label="Pallet", origin_country="CN", currency="USD", basis="CONFIRMED", quote_ref="FWD-88"
    )
    assert option.quote_ref == "FWD-88"


def test_estimate_supply_option_needs_no_quote_ref() -> None:
    option = CreateSupplyOptionRequest(label="Pallet", origin_country="CN", currency="USD", basis="ESTIMATE")
    assert option.quote_ref is None
