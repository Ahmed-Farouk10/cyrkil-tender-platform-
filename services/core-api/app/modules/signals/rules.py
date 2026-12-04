"""Pure rules of signal review: a dismissal needs a reason, and a note is trimmed and kept short. No I/O."""

MAX_NOTE_LENGTH = 500


def note_problem(status: str, note: str | None) -> str | None:
    """The error code when the decision is not allowed as given, else None. A dismissal must say why."""
    if status == "DISMISSED" and not (note and note.strip()):
        return "NOTE_REQUIRED"
    return None


def clean_note(note: str | None) -> str | None:
    cleaned = (note or "").strip()
    return cleaned or None
