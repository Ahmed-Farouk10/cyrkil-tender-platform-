from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from app.modules.private_requests.schemas import CreatePrivateTenderRequest

BASE = {"title": "Pumps", "buyer_name": "Water Board", "buyer_country": "FR", "sector_code": "agriculture"}
WHEN = datetime(2027, 3, 1, 9, 0, tzinfo=UTC)


def _req(**extra: object) -> CreatePrivateTenderRequest:
    return CreatePrivateTenderRequest(**BASE, **extra)


def test_published_time_keeps_its_zone() -> None:
    req = _req(closing_at_utc=WHEN, closing_time_published=True, buyer_timezone="Europe/Paris")
    assert req.buyer_timezone == "Europe/Paris" and req.closing_time_published


def test_date_only_has_no_time_and_no_zone() -> None:
    req = _req(closing_at_utc=WHEN)
    assert req.closing_time_published is False and req.buyer_timezone is None


@pytest.mark.parametrize(
    "extra",
    [
        {"closing_at_utc": WHEN, "closing_time_published": True},  # time without zone
        {"buyer_timezone": "Europe/Paris"},  # zone without date
        {"closing_at_utc": WHEN, "buyer_timezone": "Mars/Olympus"},  # unknown zone
    ],
)
def test_inconsistent_deadline_flags_are_refused(extra: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        _req(**extra)
