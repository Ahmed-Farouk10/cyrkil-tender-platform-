"""Deterministic comparison of two versions of a document's text. Line-based, with no model involved.

The same two texts always give the same diff. Trailing whitespace on a line is ignored, so a re-saved file that only
changed its line endings does not show as changed.
"""

from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Literal

DiffOp = Literal["SAME", "ADDED", "REMOVED"]


@dataclass(frozen=True)
class DiffLine:
    op: DiffOp
    text: str


@dataclass(frozen=True)
class TextDiff:
    lines: tuple[DiffLine, ...]
    added: int
    removed: int


def _normalise(text: str) -> list[str]:
    return [line.rstrip() for line in text.splitlines()]


def compare_texts(before: str, after: str) -> TextDiff:
    """Line diff from `before` to `after`, in document order."""
    old, new = _normalise(before), _normalise(after)
    lines: list[DiffLine] = []
    for tag, i1, i2, j1, j2 in SequenceMatcher(a=old, b=new, autojunk=False).get_opcodes():
        if tag == "equal":
            lines.extend(DiffLine("SAME", text) for text in old[i1:i2])
            continue
        if tag in ("delete", "replace"):
            lines.extend(DiffLine("REMOVED", text) for text in old[i1:i2])
        if tag in ("insert", "replace"):
            lines.extend(DiffLine("ADDED", text) for text in new[j1:j2])
    added = sum(1 for line in lines if line.op == "ADDED")
    removed = sum(1 for line in lines if line.op == "REMOVED")
    return TextDiff(lines=tuple(lines), added=added, removed=removed)


def content_changed(before_sha256: str, after_sha256: str) -> bool:
    """Whether the file itself changed. The hash decides this, not the text, so it is exact."""
    return before_sha256 != after_sha256
