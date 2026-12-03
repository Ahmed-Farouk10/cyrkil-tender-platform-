import pytest
from pydantic import ValidationError

from app.modules.private_requests.schemas import CreatePrivateTenderRequest

_VALID = {
    "title": "Pump supply for depot",
    "buyer_name": "Depot Authority",
    "buyer_country": "FR",
    "sector_code": "electrical",
}


def test_valid_request_is_accepted_and_trimmed() -> None:
    body = CreatePrivateTenderRequest(**{**_VALID, "title": "  Pump supply  "})
    assert body.title == "Pump supply"


def test_unknown_sector_is_rejected() -> None:
    with pytest.raises(ValidationError):
        CreatePrivateTenderRequest(**{**_VALID, "sector_code": "NOT_A_SECTOR"})


def test_blank_title_is_rejected() -> None:
    with pytest.raises(ValidationError):
        CreatePrivateTenderRequest(**{**_VALID, "title": "   "})


def test_buyer_country_must_be_two_upper_case_letters() -> None:
    with pytest.raises(ValidationError):
        CreatePrivateTenderRequest(**{**_VALID, "buyer_country": "fr"})
