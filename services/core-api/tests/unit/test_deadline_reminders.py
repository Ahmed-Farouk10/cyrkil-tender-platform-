"""Reminder rows for a tender version: pure function, no database."""

from datetime import UTC, datetime
from uuid import uuid4

from app.db.models import Tender, TenderVersion
from app.modules.deadlines.service import reminder_events

NOW = datetime(2027, 1, 9, 0, 0, tzinfo=UTC)
CLOSING = datetime(2027, 1, 15, 23, 59, 59, tzinfo=UTC)
ENQUIRY = datetime(2027, 1, 10, 12, 0, tzinfo=UTC)


def _tender() -> Tender:
    return Tender(id=uuid4(), tenant_id=uuid4(), external_ref="TEST-REM", reminder_lead_days=[7, 1])


def _version(closing=CLOSING, enquiry=ENQUIRY, published=True) -> TenderVersion:
    return TenderVersion(
        id=uuid4(),
        tenant_id=uuid4(),
        version_number=2,
        closing_at_utc=closing,
        closing_time_published=published,
        timezone_published=True,
        enquiry_deadline_utc=enquiry,
    )


def _times(events, kind: str) -> list[datetime]:
    return sorted(e.scheduled_for_utc for e in events if e.payload_json["kind"] == kind)


def test_lead_days_give_one_closing_and_one_enquiry_reminder_each() -> None:
    tender, version = _tender(), _version()
    events = reminder_events(tender, version, [7, 1], datetime(2027, 1, 1, tzinfo=UTC))

    assert len(events) == 4
    assert _times(events, "CLOSING") == [datetime(2027, 1, 8, 23, 59, 59, tzinfo=UTC), datetime(2027, 1, 14, 23, 59, 59, tzinfo=UTC)]
    assert _times(events, "ENQUIRY") == [datetime(2027, 1, 3, 12, 0, tzinfo=UTC), datetime(2027, 1, 9, 12, 0, tzinfo=UTC)]
    closing = next(e for e in events if e.payload_json["kind"] == "CLOSING")
    assert closing.event_type == "DEADLINE_REMINDER_V2"
    assert closing.status == "PENDING"
    assert closing.tenant_id == tender.tenant_id and closing.tender_id == tender.id
    assert closing.payload_json == {
        "version_number": 2,
        "closing_at_utc": CLOSING.isoformat(),
        "lead_days": closing.payload_json["lead_days"],
        "kind": "CLOSING",
        "closing_time_published": True,
    }


def test_past_reminders_are_skipped() -> None:
    events = reminder_events(_tender(), _version(), [7, 1], NOW)

    # 8 Jan 23:59 is before NOW; 3 Jan is before NOW; 9 Jan 12:00 and 14 Jan are still ahead.
    assert _times(events, "CLOSING") == [datetime(2027, 1, 14, 23, 59, 59, tzinfo=UTC)]
    assert _times(events, "ENQUIRY") == [datetime(2027, 1, 9, 12, 0, tzinfo=UTC)]


def test_null_dates_give_no_reminders() -> None:
    assert reminder_events(_tender(), _version(closing=None, enquiry=None), [7, 1], NOW) == []


def test_only_the_enquiry_date_gives_enquiry_reminders() -> None:
    events = reminder_events(_tender(), _version(closing=None), [7, 1], datetime(2027, 1, 1, tzinfo=UTC))
    assert {e.payload_json["kind"] for e in events} == {"ENQUIRY"}
    assert len(events) == 2


def test_unpublished_closing_time_is_still_reminded_and_flagged() -> None:
    events = reminder_events(_tender(), _version(published=False), [1], datetime(2027, 1, 1, tzinfo=UTC))
    closing = [e for e in events if e.payload_json["kind"] == "CLOSING"]
    assert len(closing) == 1
    assert closing[0].payload_json["closing_time_published"] is False


def test_enquiry_type_matches_the_cancel_pattern() -> None:
    events = reminder_events(_tender(), _version(), [1], datetime(2027, 1, 1, tzinfo=UTC))
    enquiry = [e for e in events if e.payload_json["kind"] == "ENQUIRY"]
    assert [e.event_type for e in enquiry] == ["DEADLINE_REMINDER_ENQUIRY_V2"]
    # cancel_pending_deadline_reminders matches LIKE 'DEADLINE_REMINDER%'.
    assert all(e.event_type.startswith("DEADLINE_REMINDER") for e in events)


def test_closed_cancelled_or_awarded_notices_get_no_reminders() -> None:
    for status in ("CLOSED", "CANCELLED", "AWARDED"):
        tender = _tender()
        tender.notice_status = status
        assert reminder_events(tender, _version(), [7, 1], NOW) == []
