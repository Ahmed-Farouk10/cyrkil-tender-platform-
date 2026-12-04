"""Document Q&A against live postgres and the ai-worker: indexing with row-level isolation, verified answers, a fabricated
claim that is dropped, abstention, an embedding outage that is reported, and audited human confirmation."""

import hashlib
import math
import random
from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient, ConnectError
import pytest
from sqlalchemy import select

from app.core.ai_client import AiWorkerClient
from app.db.models import AuditLog, DocumentChunk
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.modules.document_qa import router as document_qa_router
from app.modules.document_qa.schemas import EMBEDDING_DIMENSIONS
from app.modules.document_qa.verifier import ABSTAIN_TEXT
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENANT_RIVAL_ID, TENDER_SEED_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401

QUESTION = "Within how many days must the pumps be delivered?"
PENALTY_QUESTION = "What penalty applies after day 30?"


def _offline_vector(text: str) -> list[float]:
    # Seeded by the text, as the ai-worker's offline provider is, so retrieval order is the same on every run.
    rng = random.Random(hashlib.sha256(text.encode()).digest())
    raw = [rng.uniform(-1.0, 1.0) for _ in range(EMBEDDING_DIMENSIONS)]
    norm = math.sqrt(sum(x * x for x in raw)) or 1.0
    return [x / norm for x in raw]


async def _offline_embed(_self: AiWorkerClient, payload: dict[str, Any], route: str | None = None) -> dict[str, Any]:
    return {"vectors": [_offline_vector(t) for t in payload["texts"]], "dimensions": EMBEDDING_DIMENSIONS, "provider": "offline_fixture"}


async def _offline_answer(_self: AiWorkerClient, payload: dict[str, Any], route: str | None = None) -> dict[str, Any]:
    # Each of the top passages, quoted whole: every quote is verbatim, so the verifier keeps it. No label: the quote is shown.
    claims = [{"citations": [{"chunk_id": p["chunk_id"], "quote": p["text"]}]} for p in payload["passages"][:3]]
    return {"claims": claims, "unanswered": [], "provider": "offline_fixture"}


async def _offline_rerank(_self: AiWorkerClient, payload: dict[str, Any], route: str | None = None) -> dict[str, Any]:
    # Equal scores: the fused order stands, as it does when the reranker is down.
    return {"scores": [0.0] * len(payload["passages"]), "provider": "offline_fixture"}


async def _offline_rewrite(_self: AiWorkerClient, payload: dict[str, Any], route: str | None = None) -> dict[str, Any]:
    return {"keywords": payload["question"], "provider": "offline_fixture"}


@pytest.fixture(autouse=True)
def offline_ai(monkeypatch: pytest.MonkeyPatch) -> None:
    # The ai-worker is not running in CI. Only its two calls are stubbed; chunking, retrieval, RRF and verification stay real.
    monkeypatch.setattr(AiWorkerClient, "embed", _offline_embed)
    monkeypatch.setattr(AiWorkerClient, "ask_documents", _offline_answer)
    monkeypatch.setattr(AiWorkerClient, "rerank", _offline_rerank)
    monkeypatch.setattr(AiWorkerClient, "rewrite_query", _offline_rewrite)


def _headers(tenant: UUID = TENANT_CYRKIL_ID, key: str | None = None) -> dict[str, str]:
    return {"X-Tenant-ID": str(tenant), "X-Actor-ID": str(USER_CLAIRE_ID), "Idempotency-Key": key or f"qa-{uuid4()}"}


def _spec() -> bytes:
    # A marker line keeps every test's file unique, so the upload is never treated as already uploaded.
    marker = uuid4().hex[:8]
    return (
        f"Spec {marker}\n"
        "4.2 Delivery\n"
        "The supplier shall deliver the pumps within 90 days of award to the Cairo depot.\n\n"
        "Article 12 Penalties\n"
        "A penalty of 0.5% per week applies after day 30."
    ).encode()


async def _upload_and_index(client: AsyncClient) -> dict[str, Any]:
    uploaded = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents",
        params={"filename": "spec.txt"},
        content=_spec(),
        headers=_headers(),
    )
    assert uploaded.status_code == 200, uploaded.text
    document_id = uploaded.json()["document_id"]
    indexed = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents/{document_id}/index", headers=_headers()
    )
    assert indexed.status_code == 200, indexed.text
    return {"document_id": document_id, **indexed.json()}


async def _ask(client: AsyncClient, question: str) -> dict[str, Any]:
    res = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/ask", json={"question": question}, headers=_headers())
    assert res.status_code == 200, res.text
    return res.json()


@pytest.mark.asyncio
async def test_upload_is_chunked_and_embedded_and_invisible_to_another_tenant(client: AsyncClient) -> None:  # noqa: F811
    indexed = await _upload_and_index(client)
    assert indexed["embedding_status"] == "EMBEDDED"
    assert indexed["chunks"] >= 1 and indexed["embedded_chunks"] == indexed["chunks"]

    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        own = (await session.execute(select(DocumentChunk).where(DocumentChunk.document_id == UUID(indexed["document_id"])))).scalars().all()
        assert len(own) == indexed["chunks"]
        assert all(chunk.embedding is not None for chunk in own)
        await set_tenant_context(session, TENANT_RIVAL_ID)
        seen = (await session.execute(select(DocumentChunk).where(DocumentChunk.document_id == UUID(indexed["document_id"])))).scalars().all()
        assert seen == []


@pytest.mark.asyncio
async def test_verified_answer_cites_passages_it_was_given(client: AsyncClient) -> None:  # noqa: F811
    indexed = await _upload_and_index(client)
    body = await _ask(client, QUESTION)
    assert body["status"] in {"ANSWERED", "PARTIAL"}
    assert body["answered_by"] == "offline_fixture"
    assert body["verified_count"] >= 1
    passages = {source["chunk_id"]: source["text"] for source in body["sources"]}
    assert any(source["document_id"] == indexed["document_id"] for source in body["sources"])
    for claim in body["claims"]:
        for citation in claim["citations"]:
            assert citation["chunk_id"] in passages
            assert " ".join(citation["quote"].split()) in " ".join(passages[citation["chunk_id"]].split())


@pytest.mark.asyncio
async def test_a_fabricated_claim_is_not_shown_and_the_answer_abstains(
    client: AsyncClient,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _upload_and_index(client)

    async def fabricated(payload: dict[str, Any], route: str | None = None) -> dict[str, Any]:
        # The label states a figure the quote does not contain: the verifier must drop the claim.
        chunk_id = payload["passages"][0]["chunk_id"]
        claim = {"label": "Delivery is due within 45 days.", "citations": [{"chunk_id": chunk_id, "quote": "within 90 days"}]}
        return {"claims": [claim], "unanswered": [], "provider": "offline_fixture"}

    monkeypatch.setattr(document_qa_router._service._ai, "ask_documents", fabricated)
    body = await _ask(client, QUESTION)
    assert body["status"] == "ABSTAINED"
    assert body["answer"].startswith(ABSTAIN_TEXT)
    assert body["claims"] == []
    assert body["dropped_count"] == 1


@pytest.mark.asyncio
async def test_a_question_the_documents_do_not_answer_never_reaches_the_model(
    client: AsyncClient,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _upload_and_index(client)

    async def must_not_be_called(_payload: dict[str, Any], route: str | None = None) -> dict[str, Any]:
        raise AssertionError("the model was asked about a question the passages do not match")

    monkeypatch.setattr(document_qa_router._service._ai, "ask_documents", must_not_be_called)
    body = await _ask(client, "zzqxv blorp quandary")
    assert body["status"] == "ABSTAINED"
    assert body["answer"].startswith(ABSTAIN_TEXT)
    assert body["answered_by"] is None


@pytest.mark.asyncio
async def test_an_embedding_outage_is_reported_and_full_text_still_answers(
    client: AsyncClient,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def unreachable(_payload: dict[str, Any], route: str | None = None) -> dict[str, Any]:
        raise ConnectError("embedding service down")

    monkeypatch.setattr(document_qa_router._service._ai, "embed", unreachable)
    indexed = await _upload_and_index(client)
    assert indexed["embedding_status"] == "NOT_EMBEDDED"
    assert indexed["embedded_chunks"] == 0
    assert indexed["embedding_error"]

    body = await _ask(client, QUESTION)
    assert body["embedding_status"] == "FTS_ONLY"
    assert body["status"] in {"ANSWERED", "PARTIAL"}


@pytest.mark.asyncio
async def test_confirmation_is_audited_once_and_refused_for_an_abstention(client: AsyncClient) -> None:  # noqa: F811
    await _upload_and_index(client)
    answer = await _ask(client, QUESTION)
    path = f"/api/v1/tenders/{TENDER_SEED_ID}/ask/{answer['answer_id']}/confirm"

    first = await client.post(path, headers=_headers())
    assert first.status_code == 200, first.text
    assert first.json()["status"] == "CONFIRMED"
    again = await client.post(path, headers=_headers())
    assert again.status_code == 409

    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        rows = (
            await session.execute(
                select(AuditLog.action).where(AuditLog.entity_id == UUID(answer["answer_id"]))
            )
        ).scalars().all()
    assert sorted(rows) == ["DOCUMENT_QA_ANSWERED", "DOCUMENT_QA_CONFIRMED"]

    abstained = await _ask(client, "zzqxv blorp quandary")
    refused = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/ask/{abstained['answer_id']}/confirm", headers=_headers()
    )
    assert refused.status_code == 422


@pytest.mark.asyncio
async def test_an_explicit_version_must_belong_to_the_tender(client: AsyncClient) -> None:  # noqa: F811
    res = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/ask",
        json={"question": QUESTION, "tender_version_id": str(uuid4())},
        headers=_headers(),
    )
    assert res.status_code == 404
