"""Splits the pages of a tender document into passages for retrieval. Pure: no I/O, no database.

A passage holds whole paragraphs or sentences, never a cut mid-word, and stays within MAX_CHUNK_CHARS. It never spans
two pages, so its page is exact. Its clause reference is the nearest numbered heading before it in the document,
or None when the document has none yet.
"""

from collections.abc import Mapping
from dataclasses import dataclass
import re

MAX_CHUNK_CHARS = 1200

# A numbered heading: "Article 12", "Section 3.1", "Clause 4", or a dotted number such as "4.2" that starts a line.
_HEADING = re.compile(
    r"^\s*((?:Article|Section|Clause)\s+\d+(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)(?=[\s.:)\-–]|$)",
    re.IGNORECASE,
)
# Zero-width split before every heading, so a heading always starts a piece.
_HEADING_START = re.compile(r"^(?=\s*(?:(?:Article|Section|Clause)\s+\d|\d+\.\d))", re.IGNORECASE | re.MULTILINE)


@dataclass(frozen=True)
class Chunk:
    index: int
    page: int
    clause_ref: str | None
    text: str


def _fit(text: str) -> list[str]:
    """Pieces no longer than the limit: a long paragraph splits at sentence ends, a long sentence at a space."""
    if len(text) <= MAX_CHUNK_CHARS:
        return [text]
    pieces: list[str] = []
    for sentence in re.split(r"(?<=[.!?;])\s+", text):
        while len(sentence) > MAX_CHUNK_CHARS:
            cut = sentence.rfind(" ", 0, MAX_CHUNK_CHARS + 1)
            cut = cut if cut > 0 else MAX_CHUNK_CHARS
            pieces.append(sentence[:cut].strip())
            sentence = sentence[cut:].strip()
        if sentence:
            pieces.append(sentence)
    return pieces


def _pieces(page_text: str) -> list[str]:
    pieces: list[str] = []
    for block in _HEADING_START.split(page_text):
        for paragraph in re.split(r"\n\s*\n", block):
            if paragraph.strip():
                pieces.extend(_fit(paragraph.strip()))
    return pieces


def chunk_pages(pages: Mapping[int, str]) -> list[Chunk]:
    """Passages of every page, in document order. Blank pages produce nothing."""
    chunks: list[Chunk] = []
    ref: str | None = None  # nearest clause reference seen so far in the document
    for page in sorted(pages):
        buffer: list[str] = []
        size = 0
        start_ref = ref

        def flush() -> None:
            chunks.append(Chunk(index=len(chunks), page=page, clause_ref=start_ref, text="\n".join(buffer)))

        for piece in _pieces(pages[page]):
            heading = _HEADING.match(piece)
            new_size = size + 1 + len(piece) if buffer else len(piece)
            if buffer and new_size > MAX_CHUNK_CHARS:
                flush()
                buffer, size, new_size = [], 0, len(piece)
                start_ref = ref
            if not buffer and heading:
                start_ref = heading.group(1)
            buffer.append(piece)
            size = new_size
            if heading:
                ref = heading.group(1)
        if buffer:
            flush()
    return chunks
