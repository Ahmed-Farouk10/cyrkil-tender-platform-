"""Budget routing and neuron pricing, reranker ordering, the cache key, the paused answer, and the label rule. Pure."""

from uuid import uuid4

import pytest

from app.modules.document_qa.budget import neurons_for, route_for, tenant_share
from app.modules.document_qa.retrieval import normalise_question, rerank_order
from app.modules.document_qa.schemas import ModelCitation, ModelClaim
from app.modules.document_qa.verifier import ABSTAIN_TEXT, PAUSED_TEXT, Citation, Claim, compose_paused, verify_claims

LLAMA = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"


def test_llama_rates_are_the_published_usd_prices_in_neurons() -> None:
    # $0.293 per M input tokens and $2.253 per M output tokens, at $0.011 per 1,000 neurons.
    assert neurons_for(LLAMA, 1_000_000, 0) == 26637
    assert neurons_for(LLAMA, 0, 1_000_000) == 204819


def test_a_typical_question_costs_about_130_neurons_and_rounding_only_overcounts() -> None:
    assert neurons_for(LLAMA, 2600, 300) == 131
    assert neurons_for(LLAMA, 1, 0) == 1  # any call costs at least one neuron, never zero


def test_an_unknown_model_is_priced_at_the_dearest_rate() -> None:
    assert neurons_for("@cf/some/new-model", 1_000_000, 0) >= neurons_for(LLAMA, 1_000_000, 0)


def test_embedding_and_reranker_rates_match_the_pricing_page() -> None:
    assert neurons_for("@cf/baai/bge-m3", 1_000_000, 0) == 1073  # $0.0118 per M input tokens
    assert neurons_for("@cf/baai/bge-reranker-base", 1_000_000, 0) == 283  # $0.00311 per M input tokens


def test_routes_by_account_fraction_and_tenant_share() -> None:
    ceiling = 9000
    assert route_for(0, 0, ceiling, 4500) == "PRIMARY"
    assert route_for(8099, 0, ceiling, 4500) == "PRIMARY"
    assert route_for(8100, 0, ceiling, 4500) == "CHEAPEST"  # 90%
    assert route_for(9000, 0, ceiling, 4500) == "FALLBACK_ONLY"  # 100%
    assert route_for(100, 4500, ceiling, 4500) == "FALLBACK_ONLY"  # tenant used its share


def test_a_zero_ceiling_is_always_fallback_only() -> None:
    assert route_for(0, 0, 0, 0) == "FALLBACK_ONLY"


def test_tenant_share_is_a_fraction_of_the_ceiling_clamped_to_0_1() -> None:
    assert tenant_share(9000, 0.5) == 4500
    assert tenant_share(9000, 2.0) == 9000
    assert tenant_share(9000, -1) == 0


def test_rerank_order_puts_the_best_score_first_and_keeps_ties_in_fused_order() -> None:
    assert rerank_order(["a", "b", "c"], [0.1, 0.9, 0.9]) == ["b", "c", "a"]
    assert rerank_order(["a", "b", "c"], [0.0, 0.0, 0.0]) == ["a", "b", "c"]


def test_rerank_order_falls_back_to_the_fused_order_without_usable_scores() -> None:
    assert rerank_order(["a", "b"], None) == ["a", "b"]
    assert rerank_order(["a", "b"], [0.5]) == ["a", "b"]  # a score missing: do not guess
    assert rerank_order(["a", "b"], [float("nan"), 1.0]) == ["a", "b"]


def test_question_key_ignores_case_spacing_and_trailing_punctuation() -> None:
    assert normalise_question("  What  is the DEADLINE? ") == normalise_question("what is the deadline")
    assert normalise_question("Quel est le délai ?") != normalise_question("Quel est le prix ?")


def test_paused_answer_says_when_ai_returns_and_that_documents_are_searchable() -> None:
    composed = compose_paused("notice.pdf (version 1)")
    assert composed.status == "PAUSED"
    assert composed.text.startswith(PAUSED_TEXT)
    assert "still searchable" in composed.text
    assert not composed.text.startswith(ABSTAIN_TEXT)


def test_a_label_is_the_claim_text_and_a_label_free_claim_shows_its_quote() -> None:
    chunk = uuid4()
    quote = "The offer validity is 90 days from the deadline."
    labelled = ModelClaim(label="offer validity", citations=[ModelCitation(chunk_id=chunk, quote=quote)])
    bare = ModelClaim(citations=[ModelCitation(chunk_id=chunk, quote=quote)])
    assert labelled.display_text() == "offer validity"
    assert bare.display_text() == quote


def test_a_label_that_states_an_unquoted_figure_is_dropped() -> None:
    chunk = uuid4()
    passages = {chunk: "The offer validity is 90 days from the deadline."}
    bad = Claim(text="Offer validity is 45 days.", citations=(Citation(chunk, "The offer validity is 90 days from the deadline."),))
    good = Claim(text="offer validity", citations=(Citation(chunk, "The offer validity is 90 days from the deadline."),))
    verification = verify_claims([bad, good], passages)
    assert [c.text for c in verification.kept] == ["offer validity"]
    assert verification.dropped == 1


@pytest.mark.parametrize("label", ["Deadline for offers", "deadline for offers"])
def test_a_capitalised_label_word_must_also_be_in_its_quote(label: str) -> None:
    # The verifier is unchanged: "Deadline" is a name-like word, so it has to appear in the quote. Labels are written in
    # lower case for that reason.
    chunk = uuid4()
    quote = "Offers must reach the office by the closing time."
    verification = verify_claims([Claim(text=label, citations=(Citation(chunk, quote),))], {chunk: quote})
    assert (verification.dropped == 1) == (label[0].isupper())


@pytest.mark.asyncio
async def test_a_reranker_outage_keeps_the_fused_order(monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace

    from httpx import ConnectError

    from app.core.ai_client import AiWorkerClient
    from app.modules.document_qa.service import DocumentQaService, _Spend

    async def down(self: AiWorkerClient, payload: dict, route: str | None = None) -> dict:
        raise ConnectError("reranker down")

    monkeypatch.setattr(AiWorkerClient, "rerank", down)
    # None means "no scores": the caller keeps the fused order, and the answer is not held up by the reranker.
    candidates = [SimpleNamespace(text="first passage"), SimpleNamespace(text="second passage")]
    assert await DocumentQaService()._rerank("q", candidates, "PRIMARY", _Spend()) is None
