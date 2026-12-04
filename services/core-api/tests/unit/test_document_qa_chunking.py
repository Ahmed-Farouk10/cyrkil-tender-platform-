"""Chunking of tender pages: size limits, page boundaries, paragraph and sentence cuts, nearest clause reference."""

from app.modules.document_qa.chunking import MAX_CHUNK_CHARS, chunk_pages


def test_short_page_is_one_chunk_with_no_clause_reference() -> None:
    chunks = chunk_pages({1: "Bidders must hold a valid licence."})
    assert len(chunks) == 1
    assert chunks[0].page == 1
    assert chunks[0].clause_ref is None
    assert chunks[0].text == "Bidders must hold a valid licence."


def test_every_chunk_stays_within_the_limit_and_keeps_its_page() -> None:
    long_paragraph = " ".join(f"Sentence number {i} describes one delivery condition." for i in range(200))
    chunks = chunk_pages({1: long_paragraph, 2: "Short page."})
    assert chunks, "expected chunks"
    assert all(len(chunk.text) <= MAX_CHUNK_CHARS for chunk in chunks)
    assert {chunk.page for chunk in chunks} == {1, 2}
    assert [chunk.index for chunk in chunks] == list(range(len(chunks)))


def test_a_chunk_never_spans_two_pages() -> None:
    chunks = chunk_pages({1: "Page one text.", 2: "Page two text."})
    assert [(c.page, c.text) for c in chunks] == [(1, "Page one text."), (2, "Page two text.")]


def test_paragraphs_are_not_cut_mid_sentence() -> None:
    paragraphs = "\n\n".join(f"Paragraph {i}. " + ("word " * 150).strip() + "." for i in range(6))
    for chunk in chunk_pages({1: paragraphs}):
        assert chunk.text.endswith(".")


def test_a_passage_takes_the_heading_it_starts_with() -> None:
    chunks = chunk_pages({1: "4.2 Delivery\nDelivery is due in 90 days."})
    assert chunks[0].clause_ref == "4.2"


def test_clause_reference_is_the_nearest_heading_before_the_passage() -> None:
    pages = {1: "4.2 Delivery\nDelivery is due in 90 days.", 2: "Article 12 Penalties\nPenalties apply.", 3: "Plain text."}
    chunks = chunk_pages(pages)
    assert [(c.page, c.clause_ref) for c in chunks] == [(1, "4.2"), (2, "Article 12"), (3, "Article 12")]


def test_reference_carries_across_pages_until_the_next_heading() -> None:
    chunks = chunk_pages({1: "Section 3.1 Scope\nThe scope is the pumps.", 2: "Further scope text on page two."})
    assert [(c.page, c.clause_ref) for c in chunks] == [(1, "Section 3.1"), (2, "Section 3.1")]


def test_a_bare_number_inside_a_sentence_is_not_a_heading() -> None:
    chunks = chunk_pages({1: "The contract covers 12 units and 4 spares."})
    assert chunks[0].clause_ref is None


def test_blank_pages_produce_no_chunks() -> None:
    assert chunk_pages({1: "   \n\n  ", 2: "Real text."}) == chunk_pages({2: "Real text."})
