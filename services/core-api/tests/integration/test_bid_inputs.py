"""Bid inputs against live postgres and a stubbed ai-worker: extraction with a fabricated item dropped, stored rows
isolated by tenant, one audited confirmation per item, idempotent replay, and no write when the worker is down."""

import hashlib
import math
import random
from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient, ConnectError
import pytest
from sqlalchemy import select

from app.core.ai_client import AiWorkerClient
from app.db.models import AuditLog, BidInputExtraction, OutboxEvent
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.modules.document_qa.schemas import EMBEDDING_DIMENSIONS
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENANT_RIVAL_ID, TENDER_SEED_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401

SENTENCE = "The supplier shall deliver the pumps within 90 days of award to the Cairo depot."
BASE = f"/api/v1/tenders/{TENDER_SEED_ID}/bid-inputs"


def _vector(text: str) -> list[float]:
    rng = random.Random(hashlib.sha256(text.encode()).digest())
    raw = [rng.uniform(-1.0, 1.0) for _ in range(EMBEDDING_DIMENSIONS)]
    norm = math.sqrt(sum(x * x for x in raw)) or 1.0
    return [x / norm for x in raw]


async def _embed(_self: AiWorkerClient, payload: dict[str, Any]) -> dict[str, Any]:
    return {"vectors": [_vector(t) for t in payload["texts"]], "dimensions": EMBEDDING_DIMENSIONS, "provider": "offline_fixture"}


async def _extract_inputs(_self: AiWorkerClient, payload: dict[str, Any]) -> dict[str, Any]:
    # Two grounded items and one fabricated item: its quote is in no passage, so core-api must drop it.
    chunk_id = payload["passages"][0]["chunk_id"]
    return {
        "mandatory_conditions": [
            {"text": SENTENCE, "citations": [{"chunk_id": chunk_id, "quote": SENTENCE}]},
            {"text": "Bid bond of 999 EUR is required.", "citations": [{"chunk_id": chunk_id, "quote": "Bid bond of 999 EUR"}]},
        ],
        "evaluation_criteria": [],
        "required_forms": [],
        "deadlines": [
            {"kind": "CLOSING", "date_text": "within 90 days", "text": SENTENCE, "citations": [{"chunk_id": chunk_id, "quote": SENTENCE}]}
        ],
        "provider": "offline_fixture",
    }


@pytest.fixture(autouse=True)
def offline_ai(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(AiWorkerClient, "embed", _embed)
    monkeypatch.setattr(AiWorkerClient, "extract_bid_inputs", _extract_inputs)


def _headers(key: str | None = None, tenant: UUID = TENANT_CYRKIL_ID) -> dict[str, str]:
    return {"X-Tenant-ID": str(tenant), "X-Actor-ID": str(USER_CLAIRE_ID), "Idempotency-Key": key or f"bi-{uuid4()}"}


async def _upload_and_index(client: AsyncClient) -> None:
    marker = uuid4().hex[:8]
    body = (
        f"Spec {marker}\n4.2 Delivery\n{SENTENCE}\n\nArticle 12 Penalties\nA penalty of 0.5% per week applies after day 30."
    ).encode()
    uploaded = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents", params={"filename": "spec.txt"}, content=body, headers=_headers()
    )
    assert uploaded.status_code == 200, uploaded.text
    indexed = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents/{uploaded.json()['document_id']}/index", headers=_headers()
    )
    assert indexed.status_code == 200, indexed.text


@pytest.mark.asyncio
async def test_no_passages_means_a_message_to_upload_first(client: AsyncClient) -> None:  # noqa: F811
    res = await client.post(f"{BASE}/extract", headers=_headers())
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == "NO_PASSAGES"


@pytest.mark.asyncio
async def test_extraction_drops_the_fabricated_item_and_stores_the_rest(client: AsyncClient) -> None:  # noqa: F811
    await _upload_and_index(client)
    res = await client.post(f"{BASE}/extract", headers=_headers())
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["provider"] == "offline_fixture"
    assert body["kept_count"] == 2 and body["dropped_count"] == 1
    assert [item["text"] for item in body["mandatory_conditions"]] == [SENTENCE]
    assert all(item["verification_status"] == "NEEDS_REVIEW" for item in body["mandatory_conditions"])
    [deadline] = body["deadlines"]
    assert deadline["kind"] == "CLOSING" and deadline["date_text"] == "within 90 days"
    assert deadline["date_text"] in deadline["citations"][0]["quote"]
    assert body["ai_disclosure"] == "AI SYSTEM — NOT A HUMAN"

    latest = await client.get(BASE, headers=_headers())
    assert latest.status_code == 200 and latest.json()["extraction_id"] == body["extraction_id"]

    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        stored = (await session.execute(select(BidInputExtraction).where(BidInputExtraction.id == UUID(body["extraction_id"])))).scalar_one()
        assert stored.kept_count == 2 and stored.dropped_count == 1
        events = (await session.execute(select(OutboxEvent.event_type).where(OutboxEvent.payload_json["extraction_id"].astext == body["extraction_id"]))).scalars().all()
        assert events == ["BID_INPUTS_EXTRACTED"]


@pytest.mark.asyncio
async def test_extraction_rows_are_invisible_to_another_tenant(client: AsyncClient) -> None:  # noqa: F811
    await _upload_and_index(client)
    body = (await client.post(f"{BASE}/extract", headers=_headers())).json()
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_RIVAL_ID)
        seen = (await session.execute(select(BidInputExtraction).where(BidInputExtraction.id == UUID(body["extraction_id"])))).scalars().all()
        assert seen == []


@pytest.mark.asyncio
async def test_confirmation_is_audited_once_per_item(client: AsyncClient) -> None:  # noqa: F811
    await _upload_and_index(client)
    body = (await client.post(f"{BASE}/extract", headers=_headers())).json()
    path = f"{BASE}/{body['extraction_id']}/items/mandatory_conditions-0/confirm"

    first = await client.post(path, headers=_headers())
    assert first.status_code == 200, first.text
    assert first.json()["verification_status"] == "CONFIRMED"
    assert (await client.post(path, headers=_headers())).status_code == 409
    assert (await client.post(f"{BASE}/{body['extraction_id']}/items/no-such-item/confirm", headers=_headers())).status_code == 404

    latest = (await client.get(BASE, headers=_headers())).json()
    assert latest["mandatory_conditions"][0]["verification_status"] == "CONFIRMED"
    assert latest["mandatory_conditions"][0]["confirmed_by"] == str(USER_CLAIRE_ID)
    assert latest["deadlines"][0]["verification_status"] == "NEEDS_REVIEW"

    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        rows = (
            await session.execute(select(AuditLog.action).where(AuditLog.entity_id == UUID(body["extraction_id"])))
        ).scalars().all()
    assert sorted(rows) == ["BID_INPUTS_EXTRACTED", "BID_INPUT_CONFIRMED"]


@pytest.mark.asyncio
async def test_a_replayed_extraction_returns_the_same_result_and_stores_once(client: AsyncClient) -> None:  # noqa: F811
    await _upload_and_index(client)
    key = f"bi-replay-{uuid4()}"
    first = await client.post(f"{BASE}/extract", headers=_headers(key))
    again = await client.post(f"{BASE}/extract", headers=_headers(key))
    assert first.status_code == 200 and again.status_code == 200
    assert again.json()["extraction_id"] == first.json()["extraction_id"]
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        count = len((await session.execute(select(BidInputExtraction).where(BidInputExtraction.tender_id == TENDER_SEED_ID))).scalars().all())
    assert count == 1


@pytest.mark.asyncio
async def test_a_worker_outage_stores_nothing(client: AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    await _upload_and_index(client)

    async def unreachable(_self: AiWorkerClient, _payload: dict[str, Any]) -> dict[str, Any]:
        raise ConnectError("ai-worker down")

    monkeypatch.setattr(AiWorkerClient, "extract_bid_inputs", unreachable)
    res = await client.post(f"{BASE}/extract", headers=_headers())
    assert res.status_code == 503
    assert res.json()["detail"]["code"] == "AI_UNAVAILABLE"
    assert (await client.get(BASE, headers=_headers())).json() is None
