"""Open-notice rule of saved searches and validation of the stored query. Pure, no database."""

from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from app.modules.saved_searches.rules import is_open_notice
from app.modules.saved_searches.schemas import CreateSavedSearchRequest, SavedSearchQuery

NOW = datetime(2026, 12, 3, 12, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    "deadline",
    [None, "", "   ", "not a date", "2026-13-01", "2026-12-03T10:00:00"],
)
def test_unknown_or_untimed_deadline_is_not_open(deadline: str | None) -> None:
    assert is_open_notice(deadline, NOW) is False


def test_future_timed_deadline_is_open_and_past_one_is_closed() -> None:
    assert is_open_notice("2026-12-03T12:00:01+00:00", NOW) is True
    assert is_open_notice("2026-12-03T12:00:00+00:00", NOW) is False
    assert is_open_notice("2026-12-02T23:59:00Z", NOW) is False


def test_timezone_offset_is_respected() -> None:
    # 14:00 in Paris (UTC+1) is 13:00 UTC: still ahead of 12:00 UTC.
    assert is_open_notice("2026-12-03T14:00:00+01:00", NOW) is True
    assert is_open_notice("2026-12-03T11:00:00+01:00", NOW) is False


def test_date_only_deadline_stays_open_through_its_day() -> None:
    assert is_open_notice("2026-12-03", NOW) is True
    assert is_open_notice("2026-12-02", NOW) is False


def test_query_normalises_text_and_drops_duplicate_countries() -> None:
    query = SavedSearchQuery(q="  pumps  ", countries=["FR", "FR", "DE"], sector=None)
    assert query.q == "pumps"
    assert query.countries == ["FR", "DE"]


@pytest.mark.parametrize("countries", [["France"], ["fr"], ["FRA"]])
def test_query_rejects_countries_that_are_not_iso_alpha2(countries: list[str]) -> None:
    with pytest.raises(ValidationError):
        SavedSearchQuery(q="pumps", countries=countries)


def test_query_rejects_unknown_sector_and_blank_text() -> None:
    with pytest.raises(ValidationError):
        SavedSearchQuery(q="pumps", sector="no-such-sector")
    with pytest.raises(ValidationError):
        SavedSearchQuery(q="   ")


def test_create_request_rejects_blank_name() -> None:
    with pytest.raises(ValidationError):
        CreateSavedSearchRequest(name="   ", query={"q": "pumps"})
