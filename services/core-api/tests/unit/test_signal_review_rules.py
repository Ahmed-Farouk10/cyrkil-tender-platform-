"""Signal review: a dismissal needs a reason; a confirmation does not."""

from app.modules.signals.rules import clean_note, note_problem


def test_dismissal_without_a_note_is_refused() -> None:
    assert note_problem("DISMISSED", None) == "NOTE_REQUIRED"
    assert note_problem("DISMISSED", "   ") == "NOTE_REQUIRED"


def test_dismissal_with_a_reason_and_any_confirmation_are_allowed() -> None:
    assert note_problem("DISMISSED", "Wrong sector: water, not power") is None
    assert note_problem("CONFIRMED", None) is None


def test_note_is_trimmed_and_blank_becomes_none() -> None:
    assert clean_note("  checked with the buyer  ") == "checked with the buyer"
    assert clean_note("   ") is None
    assert clean_note(None) is None
