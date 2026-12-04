"""Pure rules of saved searches: which notices count as matches. No I/O."""

import re
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from app.modules.saved_searches.schemas import MatchedNotice

_DATE_ONLY = re.compile(r"\d{4}-\d{2}-\d{2}")


def is_open_notice(deadline: str | None, now: datetime) -> bool:
    """A notice is open while its published deadline is still ahead.

    A date without a time stays open through its whole day (UTC). A missing deadline, or one with no timezone,
    is not open: the matcher never guesses a closing time.
    """
    if not deadline:
        return False
    text = deadline.strip()
    if _DATE_ONLY.fullmatch(text):
        try:
            return date.fromisoformat(text) >= now.astimezone(UTC).date()
        except ValueError:
            return False
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return False
    return parsed.tzinfo is not None and parsed > now


def closing_utc_of(deadline: str | None) -> str | None:
    """The deadline in UTC when it names a timezone; a date alone or no date is None, never a guessed time."""
    if not deadline:
        return None
    try:
        parsed = datetime.fromisoformat(deadline.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return None
    return parsed.astimezone(UTC).isoformat()


def routed_payload(rule_id: UUID, notice: MatchedNotice) -> dict[str, Any]:
    """Outbox payload of one routed match. tender_id stays empty: a notice is not an imported tender yet."""
    return {
        "rule_id": str(rule_id),
        "tender_id": None,
        "title": notice.title,
        "buyer": notice.buyer_name,
        "country": notice.country,
        "closing_utc": closing_utc_of(notice.deadline),
        "deadline": notice.deadline,
        "link": notice.official_url,
        "portal": notice.portal,
        "external_ref": notice.external_ref,
    }
