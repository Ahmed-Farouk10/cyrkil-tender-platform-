"""Timezone-safe deadline conversion without guessing unpublished times or zones."""

from datetime import UTC
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.db.models import TenderVersion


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
