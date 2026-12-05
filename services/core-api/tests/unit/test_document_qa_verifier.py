"""Verifier rules, one at a time, plus retrieval fusion and the abstention rule."""

from uuid import uuid4

import pytest

from app.modules.document_qa.retrieval import lexical_query, reciprocal_rank_fusion
from app.modules.document_qa.verifier import (
    ABSTAIN_TEXT,
    MIN_RELEVANCE,
    Citation,
    Claim,
    compose_answer,
    missing_names,
    verify_claims,
)

CHUNK = uuid4()
PASSAGE = "Delivery is due within 90 days of award. The supplier shall deliver to Cairo under EUR 1,500 cover."


def _claim(text: str, quote: str, chunk=CHUNK) -> Claim:
    return Claim(text=text, citations=(Citation(chunk_id=chunk, quote=quote),))


def _kept(claim: Claim) -> bool:
    return verify_claims([claim], {CHUNK: PASSAGE}).dropped == 0


def test_a_fully_grounded_claim_is_kept() -> None:
    claim = _claim("Delivery is due within 90 days of award.", "Delivery is due within 90 days of award.")
    result = verify_claims([claim], {CHUNK: PASSAGE})
    assert result.kept == [claim] and result.dropped == 0


def test_rule_a_drops_a_quote_that_is_not_in_the_passage() -> None:
    assert not _kept(_claim("Delivery is due within 60 days.", "Delivery is due within 60 days."))


def test_rule_a_accepts_a_quote_that_differs_only_in_whitespace() -> None:
    assert _kept(_claim("Delivery is due within 90 days.", "Delivery is due\nwithin   90 days of award."))


def test_rule_a_drops_an_empty_quote() -> None:
    assert not _kept(_claim("Delivery is due.", "   "))


def test_rule_b_drops_a_number_missing_from_the_quotes() -> None:
    assert not _kept(_claim("Delivery is due within 120 days.", "Delivery is due within 90 days of award."))


def test_rule_b_drops_a_currency_code_missing_from_the_quotes() -> None:
    assert not _kept(_claim("The cover is USD 1,500.", "under EUR 1,500 cover"))


def test_rule_b_accepts_a_currency_code_present_in_the_quotes() -> None:
    assert _kept(_claim("The cover is EUR 1,500.", "under EUR 1,500 cover"))


def test_rule_b_drops_a_capitalised_proper_noun_missing_from_the_quotes() -> None:
    assert not _kept(_claim("Delivery goes to Alexandria.", "The supplier shall deliver to Cairo under"))


def test_rule_b_does_not_treat_an_opening_function_word_as_a_name() -> None:
    assert _kept(_claim("The supplier must deliver under EUR 1,500 cover.", "under EUR 1,500 cover"))


def test_rule_b_still_checks_a_name_that_opens_the_sentence() -> None:
    assert not _kept(_claim("Alexandria receives the goods.", "The supplier shall deliver to Cairo under"))


def test_rule_b_treats_a_reference_code_as_checked() -> None:
    passage = "Tender ref TED-2026-418920 closes soon."
    claim = Claim(text="Reference TED-2026-418921 applies.", citations=(Citation(CHUNK, "TED-2026-418920"),))
    assert verify_claims([claim], {CHUNK: passage}).dropped == 1


def test_rule_c_drops_a_citation_to_a_passage_that_was_not_retrieved() -> None:
    other = uuid4()
    claim = _claim("Delivery is due within 90 days.", "Delivery is due within 90 days", chunk=other)
    assert verify_claims([claim], {CHUNK: PASSAGE}).dropped == 1


def test_rule_d_drops_a_claim_with_no_citation() -> None:
    claim = Claim(text="Delivery is due within 90 days.", citations=())
    assert verify_claims([claim], {CHUNK: PASSAGE}).dropped == 1


def test_rule_d_drops_a_claim_with_no_text() -> None:
    claim = Claim(text="  ", citations=(Citation(CHUNK, "Delivery is due within 90 days"),))
    assert verify_claims([claim], {CHUNK: PASSAGE}).dropped == 1


def test_one_bad_citation_drops_the_whole_claim() -> None:
    second = uuid4()
    claim = Claim(
        text="Delivery is due within 90 days.",
        citations=(Citation(CHUNK, "Delivery is due within 90 days"), Citation(second, "not anywhere")),
    )
    assert verify_claims([claim], {CHUNK: PASSAGE, second: "other text"}).dropped == 1


def test_verification_counts_kept_and_dropped() -> None:
    good = _claim("Delivery is due within 90 days.", "Delivery is due within 90 days")
    bad = _claim("Delivery is due within 30 days.", "Delivery is due within 30 days")
    result = verify_claims([good, bad], {CHUNK: PASSAGE})
    assert result.kept == [good] and result.dropped == 1


def test_abstains_when_nothing_survives() -> None:
    composed = compose_answer([], [], best_score=0.5, searched="tender.pdf (version 1)", missing=[])
    assert composed.status == "ABSTAINED"
    assert composed.text == ABSTAIN_TEXT


def test_abstains_below_the_relevance_floor_even_with_a_claim() -> None:
    claim = _claim("Delivery is due within 90 days.", "Delivery is due within 90 days")
    composed = compose_answer([claim], [], best_score=MIN_RELEVANCE / 2, searched="x", missing=[])
    assert composed.status == "ABSTAINED"


def test_partial_answer_omits_model_written_unanswered_text() -> None:
    claim = _claim("Delivery is due within 90 days.", "Delivery is due within 90 days")
    composed = compose_answer([claim], ["penalty rate"], best_score=0.5, searched="x", missing=[])
    assert composed.status == "PARTIAL"
    assert composed.text.splitlines() == ["Delivery is due within 90 days."]


def test_full_answer_has_no_not_found_lines() -> None:
    claim = _claim("Delivery is due within 90 days.", "Delivery is due within 90 days")
    composed = compose_answer([claim], [], best_score=0.5, searched="x", missing=[])
    assert composed.status == "ANSWERED"


def test_reciprocal_rank_fusion_rewards_agreement() -> None:
    a, b, c = uuid4(), uuid4(), uuid4()
    fused = reciprocal_rank_fusion([[a, b], [b, c]])
    assert fused[0][0] == b
    assert fused[0][1] == pytest.approx(1 / 62 + 1 / 61)


def test_reciprocal_rank_fusion_uses_k_60() -> None:
    a = uuid4()
    assert reciprocal_rank_fusion([[a]])[0][1] == pytest.approx(1 / 61)


def test_reciprocal_rank_fusion_of_nothing_is_empty() -> None:
    assert reciprocal_rank_fusion([[], []]) == []


def test_lexical_query_keeps_content_words_only() -> None:
    assert lexical_query("What is the delivery deadline for the pumps?") == "delivery | deadline | pumps"


def test_lexical_query_is_empty_for_filler_only() -> None:
    assert lexical_query("what is the?") == ""


def test_a_question_asserts_nothing_and_is_dropped() -> None:
    # Seen in the live eval: the model echoed the question back as a "claim", with a real quote under it.
    assert not _kept(_claim("Is delivery due within 90 days of award?", "Delivery is due within 90 days of award."))
    assert _kept(_claim("Delivery is due within 90 days of award.", "Delivery is due within 90 days of award."))


def test_french_sentence_openers_are_not_names_but_real_names_must_be_quoted() -> None:
    passage = "Date limite de réception des offres : 28/08/2026 à 15:00"
    keep = Claim(text="La date limite de réception des offres est le 28/08/2026 à 15:00", citations=(Citation(chunk_id=CHUNK, quote=passage),))
    added_name = Claim(text="La date limite à Drancy est le 28/08/2026 à 15:00", citations=(Citation(chunk_id=CHUNK, quote=passage),))
    assert verify_claims([keep], {CHUNK: passage}).dropped == 0
    assert verify_claims([added_name], {CHUNK: passage}).dropped == 1


def test_typographic_apostrophes_match_straight_ones() -> None:
    passage = "Date limite de validité de l’offre : 5 Mois"
    claim = Claim(text="La validité de l'offre est de 5 Mois.", citations=(Citation(chunk_id=CHUNK, quote="validité de l'offre : 5 Mois"),))
    assert verify_claims([claim], {CHUNK: passage}).dropped == 0


@pytest.mark.xfail(strict=True, reason="Verifier does not check negation in model wording")
def test_unsupported_negation_is_rejected() -> None:
    passage = "the contract is not renewable"
    claim = Claim(text="the contract is renewable", citations=(Citation(CHUNK, passage),))
    assert verify_claims([claim], {CHUNK: passage}).dropped == 1


@pytest.mark.xfail(strict=True, reason="Verifier cannot associate values with the correct lot and scope")
def test_wrong_lot_and_near_03_annual_scope_are_rejected() -> None:
    cases = [
        ("lot 1: 1500 euros", "lot 1: 900 euros; lot 2: 1500 euros"),
        ("montant maximal du lot 2 : 15 000 euros HT",
         "Montant maximal annuel : 17 500 euros HT (lot 1), 15 000 euros HT (lot 2)"),
    ]
    dropped = [verify_claims([Claim(text, (Citation(CHUNK, quote),))], {CHUNK: quote}).dropped
               for text, quote in cases]
    assert dropped == [1, 1]


@pytest.mark.xfail(strict=True, reason="Verifier does not assess lower-case labels against their cited field")
def test_lowercase_penalty_label_is_not_supported_by_estimated_value() -> None:
    passage = "the estimated value is 1500 euros"
    claim = Claim(text="the late penalty is 1500 euros", citations=(Citation(CHUNK, passage),))
    assert verify_claims([claim], {CHUNK: passage}).dropped == 1


def test_a_question_about_a_name_no_passage_mentions_is_not_answered() -> None:
    passages = ["Date limite de réception des offres : 28/08/2026 à 15:00"]
    assert missing_names("Quelle est la date limite de réception des offres à Drancy ?", passages) == ["Drancy"]
    assert missing_names("Quelle est la date limite de réception des offres ?", passages) == []
    claim = Claim(
        text="La date limite de réception des offres est le 28/08/2026 à 15:00",
        citations=(Citation(chunk_id=CHUNK, quote=passages[0]),),
    )
    composed = compose_answer([claim], [], best_score=0.5, searched="x", missing=["Drancy"])
    assert composed.status == "ABSTAINED" and composed.text == ABSTAIN_TEXT
