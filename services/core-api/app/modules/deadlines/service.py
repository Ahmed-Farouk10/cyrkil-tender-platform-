"""Timezone-safe deadline conversion without guessing unpublished times or zones."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.db.models import OutboxEvent, Tender, TenderVersion


def _resolve_zone(tz_name: str | None) -> ZoneInfo | None:
    if not tz_name:
        return None
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        return None


def format_deadline(version: TenderVersion, user_timezone: str = "UTC") -> dict[str, Any]:
    """Convert TenderVersion closing_at_utc to buyer and user local ISO strings.

    Never guesses 23:59 or UTC when closing time or timezone is unpublished.
    """
    enquiry_iso = (
        version.enquiry_deadline_utc.astimezone(UTC).isoformat()
        if version.enquiry_deadline_utc is not None
        else None
    )

    if not version.closing_time_published or version.closing_at_utc is None:
        return {
            "version_number": version.version_number,
            "closing_at_utc": None,
            "buyer_timezone": version.buyer_timezone,
            "buyer_local_iso": None,
            "user_timezone": user_timezone,
            "user_local_iso": None,
            "closing_time_published": version.closing_time_published,
            "timezone_published": version.timezone_published,
            "enquiry_deadline_utc": enquiry_iso,
            "bid_validity_days": version.bid_validity_days,
            "deadline_status": version.deadline_status,
            "warning": "UNPUBLISHED_TIME",
        }

    buyer_zone = _resolve_zone(version.buyer_timezone)
    if not version.timezone_published or buyer_zone is None:
        return {
            "version_number": version.version_number,
            "closing_at_utc": None,
            "buyer_timezone": version.buyer_timezone,
            "buyer_local_iso": None,
            "user_timezone": user_timezone,
            "user_local_iso": None,
            "closing_time_published": version.closing_time_published,
            "timezone_published": version.timezone_published,
            "enquiry_deadline_utc": enquiry_iso,
            "bid_validity_days": version.bid_validity_days,
            "deadline_status": version.deadline_status,
            "warning": "UNPUBLISHED_TIMEZONE",
        }

    user_zone = _resolve_zone(user_timezone) or ZoneInfo("UTC")
    utc_dt = (
        version.closing_at_utc.astimezone(UTC)
        if version.closing_at_utc.tzinfo is not None
        else version.closing_at_utc.replace(tzinfo=UTC)
    )

    return {
        "version_number": version.version_number,
        "closing_at_utc": utc_dt.isoformat(),
        "buyer_timezone": version.buyer_timezone,
        "buyer_local_iso": utc_dt.astimezone(buyer_zone).isoformat(),
        "user_timezone": str(user_zone),
        "user_local_iso": utc_dt.astimezone(user_zone).isoformat(),
        "closing_time_published": version.closing_time_published,
        "timezone_published": version.timezone_published,
        "enquiry_deadline_utc": enquiry_iso,
        "bid_validity_days": version.bid_validity_days,
        "deadline_status": version.deadline_status,
        "warning": None,
    }


def reminder_events(
    tender: Tender, version: TenderVersion, lead_days: list[int], now: datetime
) -> list[OutboxEvent]:
    """Pending reminder outbox rows for one version: lead days before its closing and enquiry deadlines.

    Deterministic. A reminder already in the past is skipped; a null deadline gets none. An unpublished
    closing time is still reminded (the date is published), with closing_time_published false in the payload.
    """
    deadlines = [
        ("CLOSING", f"DEADLINE_REMINDER_V{version.version_number}", version.closing_at_utc, "closing_at_utc"),
        (
            "ENQUIRY",
            f"DEADLINE_REMINDER_ENQUIRY_V{version.version_number}",
            version.enquiry_deadline_utc,
            "enquiry_deadline_utc",
        ),
    ]
    # A cancelled, awarded or closed notice has no deadline left to remind about.
    if tender.notice_status not in (None, "OPEN"):  # None: a new tender not yet flushed
        return []
    events: list[OutboxEvent] = []
    for kind, event_type, deadline, key in deadlines:
        if deadline is None:
            continue
        deadline = deadline.astimezone(UTC)
        for days in lead_days:
            scheduled = deadline - timedelta(days=days)
            if scheduled < now:
                continue
            payload: dict[str, Any] = {
                "version_number": version.version_number,
                key: deadline.isoformat(),
                "lead_days": days,
                "kind": kind,
            }
            if kind == "CLOSING":
                payload["closing_time_published"] = version.closing_time_published
            events.append(
                OutboxEvent(
                    id=uuid4(),
                    tenant_id=tender.tenant_id,
                    tender_id=tender.id,
                    event_type=event_type,
                    payload_json=payload,
                    status="PENDING",
                    scheduled_for_utc=scheduled,
                )
            )
    return events
