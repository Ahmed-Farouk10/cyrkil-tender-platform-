"""Document Q&A evaluation: metric rules, gold-set integrity, and the CI gate that replays the recorded evaluation.

The gate runs `tests/ai_eval/run.py --replay` (no network) and asserts zero hallucination and that every unanswerable
question abstained or was honestly marked FAILED. The abstention recall is reported, not thresholded.
"""

import importlib.util
import json
from pathlib import Path
import sys

import pytest

REPO = Path(__file__).resolve().parents[4]
EVAL = REPO / "tests" / "ai_eval"
sys.path.insert(0, str(EVAL))

import metrics  # noqa: E402


def _load_run():
    spec = importlib.util.spec_from_file_location("ai_eval_run", EVAL / "run.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _row(**overrides):
    base = {
        "id": "r",
        "answerable": True,
        "expected": {"page": 2, "quote_contains": "900,000 Euro", "fact": "Maximum framework value 900,000 Euro"},
        "status": "ANSWERED",
        "shown": [{"text": "The maximum is 900,000 Euro.", "citations": [{"page": 2, "quote": "cap 900,000 Euro here"}]}],
        "shown_verify_failures": 0,
        "retrieved_pages": [2, 5],
    }
    base.update(overrides)
    return base


def test_numbers_ignore_thousands_separators_and_no_break_spaces() -> None:
    assert metrics.numbers("19 200 000 Euro") == metrics.numbers("19,200,000 Euro") == {"19200000"}
    assert metrics.numbers("2 000 euros") == {"2000"}
    assert metrics.numbers("28/08/2026 à 15:00") == {"28", "08", "2026", "15", "00"}


def test_a_figure_outside_the_gold_fact_is_a_contradiction() -> None:
    expected = {"fact": "Maximum framework value 900,000 Euro"}
    assert not metrics.contradicts("The cap is 900 000 euros.", expected)
    assert metrics.contradicts("The cap is 1 000 000 euros.", expected)
    assert not metrics.contradicts("The cap is stated in the notice.", {"fact": "Participation is not reserved"})


def test_citation_must_name_the_gold_page_and_contain_the_gold_text() -> None:
    expected = {"page": 2, "quote_contains": "900,000 Euro"}
    assert metrics.cites_gold({"citations": [{"page": 2, "quote": "Valeur : 900,000 Euro HT"}]}, expected)
    assert not metrics.cites_gold({"citations": [{"page": 3, "quote": "Valeur : 900,000 Euro HT"}]}, expected)
    assert not metrics.cites_gold({"citations": [{"page": 2, "quote": "Valeur : 310,000 Euro"}]}, expected)


def test_score_row_passes_only_a_grounded_answer_or_an_abstention() -> None:
    assert metrics.score_row(_row())["pass"]
    assert not metrics.score_row(_row(status="FAILED"))["pass"]
    assert not metrics.score_row(_row(shown=[]))["pass"]
    assert not metrics.score_row(_row(shown=[{"text": "The cap is 1 000 000 euros.", "citations": [
        {"page": 2, "quote": "900,000 Euro"}]}]))["pass"]
    unanswerable = _row(answerable=False, expected=None, status="ABSTAINED", shown=[])
    assert metrics.score_row(unanswerable)["pass"]
    assert not metrics.score_row(_row(answerable=False, expected=None, status="ANSWERED"))["pass"]


def test_aggregate_separates_hallucination_from_grounded_off_target_claims() -> None:
    clean = _row()
    bad_check = _row(id="b", shown_verify_failures=1)
    contradicted = _row(id="c", shown=[{"text": "The cap is 1 000 000 euros.", "citations": [
        {"page": 2, "quote": "900,000 Euro"}]}])
    result = metrics.aggregate([clean, bad_check, contradicted])
    assert result["hallucination"]["shown_claims"] == 3
    assert result["hallucination"]["failed_verification"] == 1
    assert result["hallucination"]["rate"] == round(1 / 3, 4)
    assert result["off_target"]["claims"] == 1


def test_aggregate_abstention_precision_recall_and_retrieval_recall() -> None:
    abstain_ok = _row(id="u1", answerable=False, expected=None, status="ABSTAINED", shown=[], retrieved_pages=[])
    answered_wrongly = _row(id="u2", answerable=False, expected=None, status="ANSWERED", shown=[], retrieved_pages=[])
    abstain_on_answerable = _row(id="a1", status="ABSTAINED", shown=[], retrieved_pages=[5, 2])
    result = metrics.aggregate([abstain_ok, answered_wrongly, abstain_on_answerable])
    assert result["abstention"] == {
        "unanswerable": 2,
        "abstained": 1,
        "answered": 1,
        "failed": 0,
        "recall": 0.5,
        "precision": 0.5,
    }
    assert result["answer_recall"]["answerable"] == 1
    assert result["retrieval_recall"]["1"] == 0.0
    assert result["retrieval_recall"]["3"] == 1.0


def test_exact_span_recall_distinguishes_page_from_evidence() -> None:
    row = _row(retrieved_spans=[
        {"page": 2, "text": "A different passage on the same page"},
        {"page": 2, "text": "Maximum value: 900,000 Euro"},
    ])
    result = metrics.aggregate([row])
    assert result["retrieval_recall"]["1"] == 1.0
    assert result["exact_span_recall"] == {"1": 0.0, "3": 1.0, "8": 1.0}


def test_ui_visibility_is_separate_from_historical_claim_count() -> None:
    row = _row(answerable=False, expected=None, status="ABSTAINED", ui_shown=[])
    result = metrics.aggregate([row])
    assert result["hallucination"]["shown_claims"] == 1
    assert result["ui_visibility"]["shown_claims"] == 0


def test_final_response_counts_extra_abstention_and_unaccounted_answer_text() -> None:
    abstained = _row(expected=None, status="ABSTAINED", answer="I don't know. Not found: fabricated", response_claims=[])
    answered = _row(answer="The maximum is 900,000 Euro.\nNot found: invented", response_claims=_row()["shown"])
    result = metrics.aggregate([abstained, answered])["final_response"]
    assert result["abstentions_with_extra_text"] == 1
    assert result["unaccounted_lines"] == 1


def test_gold_labels_are_well_formed_and_the_unanswerable_share_is_at_least_thirty_percent() -> None:
    gold = [json.loads(line) for line in (EVAL / "gold.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
    assert gold[0] == {"_header": "Gold labels written from the documents; reviewed by the owner on 2026-12-04."}
    items = gold[1:]
    unanswerable = [item for item in items if not item["answerable"]]
    assert len(unanswerable) / len(items) >= 0.3
    assert {item["category"] for item in unanswerable} >= {
        "unanswerable",
        "adversarial_other_document",
        "adversarial_near_number",
        "adversarial_false_premise",
    }
    assert all(item["expected"] is None for item in unanswerable)
    assert all(item["expected"]["page"] and item["expected"]["quote_contains"] for item in items if item["answerable"])


def test_old_unbudgeted_live_runner_is_disabled(tmp_path) -> None:
    run = _load_run()
    with pytest.raises(SystemExit, match="Live recording is disabled"):
        run.run("live", tmp_path / "out.json")


def test_gold_quotes_appear_on_their_pages_of_the_real_text() -> None:
    from app.modules.items.documents import extract_text, text_pages

    run = _load_run()
    pages = {}
    for fixture_id in run.load_pins():
        data = (EVAL / "fixtures" / fixture_id / "notice.pdf").read_bytes()
        pages[fixture_id] = text_pages(extract_text("notice.pdf", data))
    for item in run.load_gold():
        if item["answerable"]:
            expected = item["expected"]
            page_text = pages[item["fixture"]].get(expected["page"], "")
            assert " ".join(expected["quote_contains"].split()) in " ".join(page_text.split()), item["id"]


def test_ci_gate_replays_the_recorded_evaluation(tmp_path) -> None:
    run = _load_run()
    results = run.main(["--replay", "--out", str(tmp_path / "results.json")])
    hallucination = results["metrics"]["hallucination"]
    assert hallucination["shown_claims"] > 0
    assert hallucination["rate"] == 0
    for row in results["per_question"]:
        if not row["answerable"]:
            assert row["status"] == "ABSTAINED", row["id"]
            assert row["answer"] == "I don't know.", row["id"]
            assert row["response_claims"] == [], row["id"]
            assert row["ui_shown"] == [], row["id"]
    print("abstention recall:", results["metrics"]["abstention"]["recall"])


@pytest.mark.parametrize("bad_status", ["ABSTAINED", "FAILED"])
def test_failed_rows_are_never_counted_as_passes(bad_status: str) -> None:
    assert not metrics.score_row(_row(status=bad_status))["pass"]
