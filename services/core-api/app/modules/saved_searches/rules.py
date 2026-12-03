"""Pure rules of saved searches: which notices count as matches. No I/O."""

import re
from datetime import UTC, date, datetime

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
