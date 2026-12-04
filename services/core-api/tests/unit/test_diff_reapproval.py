from types import SimpleNamespace
from uuid import uuid4

from app.modules.diff.rules import reset_sections_for_reapproval


def _section(key: str, status: str, version: int = 1, reviewer=None):
    return SimpleNamespace(section_key=key, status=status, version=version, assigned_reviewer_id=reviewer)


def test_approved_and_in_review_sections_go_back_to_reapproval_in_order():
    a = _section("a", "APPROVED", version=3)
    b = _section("b", "IN_REVIEW", version=2)
    keys = reset_sections_for_reapproval([a, b], None)
    assert keys == ["a", "b"]
    assert (a.status, a.version) == ("NEEDS_REAPPROVAL", 4)
    assert (b.status, b.version) == ("NEEDS_REAPPROVAL", 3)


def test_draft_and_other_sections_are_untouched():
    d = _section("d", "DRAFT", version=1)
    n = _section("n", "NEEDS_REAPPROVAL", version=5)
    assert reset_sections_for_reapproval([d, n], None) == []
    assert (d.status, d.version) == ("DRAFT", 1)
    assert (n.status, n.version) == ("NEEDS_REAPPROVAL", 5)


def test_default_reviewer_only_fills_a_missing_reviewer():
    default = uuid4()
    existing = uuid4()
    unassigned = _section("u", "APPROVED")
    assigned = _section("x", "APPROVED", reviewer=existing)
    reset_sections_for_reapproval([unassigned, assigned], default)
    assert unassigned.assigned_reviewer_id == default
    assert assigned.assigned_reviewer_id == existing


def test_no_default_reviewer_leaves_missing_reviewer_empty():
    s = _section("s", "IN_REVIEW")
    reset_sections_for_reapproval([s], None)
    assert s.assigned_reviewer_id is None
