from app.modules.document_history.rules import compare_texts, content_changed

SHA_A = "a" * 64
SHA_B = "b" * 64


def test_identical_texts_have_no_changes() -> None:
    diff = compare_texts("one\ntwo\n", "one\ntwo\n")
    assert (diff.added, diff.removed) == (0, 0)
    assert [line.op for line in diff.lines] == ["SAME", "SAME"]


def test_one_changed_line_is_one_removal_and_one_addition_in_place() -> None:
    diff = compare_texts("delivery in 30 days\nprice in EUR\n", "delivery in 45 days\nprice in EUR\n")
    assert (diff.added, diff.removed) == (1, 1)
    assert [(line.op, line.text) for line in diff.lines] == [
        ("REMOVED", "delivery in 30 days"),
        ("ADDED", "delivery in 45 days"),
        ("SAME", "price in EUR"),
    ]


def test_inserted_line_is_reported_as_added_only() -> None:
    diff = compare_texts("a\nc\n", "a\nb\nc\n")
    assert (diff.added, diff.removed) == (1, 0)
    assert [(line.op, line.text) for line in diff.lines] == [("SAME", "a"), ("ADDED", "b"), ("SAME", "c")]


def test_trailing_whitespace_and_line_endings_do_not_count_as_changes() -> None:
    diff = compare_texts("clause 1  \r\nclause 2\r\n", "clause 1\nclause 2")
    assert (diff.added, diff.removed) == (0, 0)


def test_text_from_nothing_is_all_added() -> None:
    diff = compare_texts("", "x\ny")
    assert (diff.added, diff.removed) == (2, 0)


def test_same_inputs_always_give_the_same_diff() -> None:
    before, after = "1\n2\n3\n4\n", "1\nx\n3\ny\n4\n"
    assert compare_texts(before, after) == compare_texts(before, after)


def test_content_changed_follows_the_hash_not_the_text() -> None:
    assert content_changed(SHA_A, SHA_A) is False
    assert content_changed(SHA_A, SHA_B) is True
