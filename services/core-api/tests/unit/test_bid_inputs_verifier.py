"""Bid-input verification: every item goes through the grounded-answer rules, deadlines keep their date as written."""

from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.modules.bid_inputs.schemas import ModelInputs
from app.modules.bid_inputs.verifier import verify_inputs

CHUNK = uuid4()
TEXT = "The supplier shall deliver the pumps within 90 days of award. Bids close 14 days after the enquiry date."
RETRIEVED = {CHUNK: TEXT}


def _cite(quote: str, chunk: object = CHUNK) -> dict:
    return {"chunk_id": str(chunk), "quote": quote}


def _model(**lists: object) -> ModelInputs:
    return ModelInputs.model_validate(lists)


def test_a_grounded_item_is_mapped_into_its_list() -> None:
    raw = _model(
        mandatory_conditions=[
            {"text": "The supplier shall deliver the pumps within 90 days of award.",
             "citations": [_cite("The supplier shall deliver the pumps within 90 days of award.")]}
        ]
    )
    verified = verify_inputs(raw, RETRIEVED)
    assert verified.kept == 1 and verified.dropped == 0
    [item] = verified.lists["mandatory_conditions"]
    assert item.text.startswith("The supplier shall deliver")
    assert verified.lists["evaluation_criteria"] == [] and verified.lists["deadlines"] == []


def test_a_fabricated_quote_is_dropped_and_counted() -> None:
    raw = _model(
        required_forms=[{"text": "Bid bond of 999 EUR is required.", "citations": [_cite("Bid bond of 999 EUR")]}]
    )
    verified = verify_inputs(raw, RETRIEVED)
    assert verified.lists["required_forms"] == []
    assert verified.kept == 0 and verified.dropped == 1


def test_a_citation_to_a_passage_that_was_not_retrieved_is_dropped() -> None:
    raw = _model(
        evaluation_criteria=[
            {"text": "within 90 days.", "citations": [_cite("within 90 days", chunk=uuid4())]}
        ]
    )
    verified = verify_inputs(raw, RETRIEVED)
    assert verified.dropped == 1 and verified.lists["evaluation_criteria"] == []


def test_an_unsupported_number_in_the_text_is_dropped() -> None:
    raw = _model(
        mandatory_conditions=[{"text": "Delivery within 45 days.", "citations": [_cite("within 90 days")]}]
    )
    assert verify_inputs(raw, RETRIEVED).dropped == 1


def test_a_deadline_keeps_its_kind_and_date_as_written() -> None:
    raw = _model(
        deadlines=[
            {
                "kind": "ENQUIRY",
                "date_text": "14 days after the enquiry date",
                "text": "Bids close 14 days after the enquiry date.",
                "citations": [_cite("Bids close 14 days after the enquiry date.")],
            }
        ]
    )
    verified = verify_inputs(raw, RETRIEVED)
    [deadline] = verified.lists["deadlines"]
    assert deadline.kind == "ENQUIRY"
    assert deadline.date_text == "14 days after the enquiry date"


def test_a_date_text_that_is_not_verbatim_in_its_quote_is_dropped() -> None:
    # The claim itself is grounded; only the date is paraphrased. A date is never parsed, so it must match word for word.
    raw = _model(
        deadlines=[
            {
                "kind": "CLOSING",
                "date_text": "fourteen days after the enquiry",
                "text": "Bids close 14 days after the enquiry date.",
                "citations": [_cite("Bids close 14 days after the enquiry date.")],
            }
        ]
    )
    verified = verify_inputs(raw, RETRIEVED)
    assert verified.lists["deadlines"] == []
    assert verified.dropped == 1


def test_a_date_text_is_checked_against_the_quote_not_the_passage() -> None:
    # "90 days" is in the passage but not in the quote that the deadline cites.
    raw = _model(
        deadlines=[
            {
                "kind": "CLOSING",
                "date_text": "90 days",
                "text": "within 90 days.",
                "citations": [_cite("Bids close 14 days after the enquiry date.")],
            }
        ]
    )
    verified = verify_inputs(raw, RETRIEVED)
    assert verified.lists["deadlines"] == []
    assert verified.dropped == 1


def test_a_malformed_deadline_kind_is_refused_by_the_schema() -> None:
    with pytest.raises(ValidationError):
        _model(deadlines=[{"kind": "PRICE_OPENING", "date_text": "90 days", "text": "x", "citations": []}])
