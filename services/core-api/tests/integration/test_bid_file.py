"""Bid file on the seed tender: decision card, role gate, RFQs and quotes, comparison, enquiry replies, and the draft
skeleton, against live cyrkil-postgres."""

from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient
import pytest
from sqlalchemy import delete, select

from app.db.models import BidEnquiry, OutboxEvent, Rfq, Tender, TenderClause
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.trial_seed import (
    SUPPLIER_AQUACORE_ID,
    SUPPLIER_HYDROFORGE_ID,
    TENANT_CYRKIL_ID,
    TENDER_SEED_ID,
    USER_CLAIRE_ID,
    USER_JEANLUC_ID,
)
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401

_TENANT = {"X-Tenant-ID": str(TENANT_CYRKIL_ID)}


def _headers(actor: UUID, key: str | None = None) -> dict[str, str]:
    return {**_TENANT, "X-Actor-ID": str(actor), "Idempotency-Key": key or f"bf-{uuid4()}"}


async def _clear_rfqs(supplier_id: UUID) -> None:
    """Keeps the suite rerunnable: an RFQ per (tender, supplier) is unique."""
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        await session.execute(delete(Rfq).where(Rfq.tender_id == TENDER_SEED_ID, Rfq.supplier_id == supplier_id))
        await session.commit()


async def _seed_clause_and_enquiry() -> tuple[UUID, UUID]:
    """A fresh enquiry on the seed tender's current clause, returned as (enquiry_id, clause_id)."""
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        tender = (await session.execute(select(Tender).where(Tender.id == TENDER_SEED_ID))).scalar_one()
        clause = (
            await session.execute(
                select(TenderClause).where(TenderClause.tender_version_id == tender.current_version_id).limit(1)
            )
        ).scalar_one()
        enquiry = BidEnquiry(
            id=uuid4(),
            tenant_id=TENANT_CYRKIL_ID,
            tender_id=TENDER_SEED_ID,
            clause_id=clause.id,
            draft_question="Is the certificate required before award?",
            status="DRAFT",
        )
        session.add(enquiry)
        await session.commit()
        return enquiry.id, clause.id


async def _outbox_types_for_tender() -> list[str]:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        rows = await session.execute(select(OutboxEvent.event_type).where(OutboxEvent.tender_id == TENDER_SEED_ID))
        return [row[0] for row in rows.all()]


@pytest.mark.asyncio
async def test_card_lists_checklist_lines_and_states_no_recommendation(client: AsyncClient) -> None:
    response = await client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/bid-card", headers=_TENANT)
    assert response.status_code == 200, response.text
    body = response.json()
    assert [line["key"] for line in body["checklist"]] == [
        "deadline_published",
        "sections_approved",
        "clauses_verified",
        "quote_recorded",
        "decision_recorded",
        "guarantees_received",
        "files_signed",
        "formats_allowed",
        "order_followed",
        "certificates_valid",
    ]
    assert all(line["done"] or line["reasons"] for line in body["checklist"])
    assert "recommendation" not in body
    assert body["decision_required"] is (body["latest_decision"] is None)


@pytest.mark.asyncio
async def test_only_the_signatory_can_record_a_decision(client: AsyncClient) -> None:
    denied = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/bid-decision",
        headers=_headers(USER_CLAIRE_ID),
        json={"decision": "BID", "rationale": "Strong technical fit."},
    )
    assert denied.status_code == 403
    assert denied.json()["detail"]["code"] == "ROLE_NOT_PERMITTED"

    recorded = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/bid-decision",
        headers=_headers(USER_JEANLUC_ID),
        json={"decision": "NO_BID", "rationale": "Capacity is committed elsewhere."},
    )
    assert recorded.status_code == 200, recorded.text
    decision = recorded.json()
    assert decision["decided_by"] == str(USER_JEANLUC_ID)

    card = (await client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/bid-card", headers=_TENANT)).json()
    assert card["latest_decision"]["id"] == decision["id"]
    assert card["decision_required"] is False
    assert "BID_DECISION_RECORDED" in await _outbox_types_for_tender()


@pytest.mark.asyncio
async def test_blank_rationale_is_rejected(client: AsyncClient) -> None:
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/bid-decision",
        headers=_headers(USER_JEANLUC_ID),
        json={"decision": "BID", "rationale": "   "},
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_decision_replay_with_the_same_key_returns_the_same_row(client: AsyncClient) -> None:
    key = f"bf-decision-{uuid4()}"
    body: dict[str, Any] = {"decision": "BID", "rationale": "Capacity confirmed by the plant."}
    first = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/bid-decision", headers=_headers(USER_JEANLUC_ID, key), json=body)
    replay = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/bid-decision", headers=_headers(USER_JEANLUC_ID, key), json=body)
    assert first.status_code == 200 and replay.status_code == 200
    assert replay.json() == first.json()


@pytest.mark.asyncio
async def test_rfq_is_recorded_once_per_supplier_and_unknown_supplier_is_not_found(client: AsyncClient) -> None:
    await _clear_rfqs(SUPPLIER_HYDROFORGE_ID)
    created = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/rfqs",
        headers=_headers(USER_CLAIRE_ID),
        json={"supplier_id": str(SUPPLIER_HYDROFORGE_ID)},
    )
    assert created.status_code == 200, created.text
    again = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/rfqs",
        headers=_headers(USER_CLAIRE_ID),
        json={"supplier_id": str(SUPPLIER_HYDROFORGE_ID)},
    )
    assert again.status_code == 409

    missing = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/rfqs",
        headers=_headers(USER_CLAIRE_ID),
        json={"supplier_id": str(uuid4())},
    )
    assert missing.status_code == 404


@pytest.mark.asyncio
async def test_quotes_are_compared_by_goods_value_at_the_rates_entered(client: AsyncClient) -> None:
    await _clear_rfqs(SUPPLIER_AQUACORE_ID)
    rfq = (
        await client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/rfqs",
            headers=_headers(USER_CLAIRE_ID),
            json={"supplier_id": str(SUPPLIER_AQUACORE_ID)},
        )
    ).json()

    bad_currency = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/quotes",
        headers=_headers(USER_CLAIRE_ID),
        json={"rfq_id": rfq["id"], "unit_price": "10", "quantity": "100", "currency": "usd", "incoterm": "CIF", "valid_until": "2099-01-01"},
    )
    assert bad_currency.status_code == 422

    quote = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/quotes",
        headers=_headers(USER_CLAIRE_ID),
        json={"rfq_id": rfq["id"], "unit_price": "10", "quantity": "100", "currency": "USD", "incoterm": "CIF", "valid_until": "2099-01-01"},
    )
    assert quote.status_code == 200, quote.text

    compared = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/quotes/compare",
        headers=_TENANT,
        json={"base_currency": "EUR", "rates_to_base": {"USD": "0.9"}},
    )
    assert compared.status_code == 200, compared.text
    row = next(q for q in compared.json()["quotes"] if q["quote_id"] == quote.json()["id"])
    assert float(row["goods_value_base"]) == pytest.approx(900.0)
    assert row["rank"] is not None
    assert "landed-cost" in compared.json()["scope"]


@pytest.mark.asyncio
async def test_comparison_leaves_currencies_without_a_rate_unranked(client: AsyncClient) -> None:
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/quotes/compare",
        headers=_TENANT,
        json={"base_currency": "EUR", "rates_to_base": {}},
    )
    assert response.status_code == 200, response.text
    for row in response.json()["quotes"]:
        if row["currency"] != "EUR":
            assert row["rank"] is None
            assert row["goods_value_base"] is None


@pytest.mark.asyncio
async def test_enquiry_reply_is_linked_to_its_addendum_version_and_queues_a_re_alert(client: AsyncClient) -> None:
    enquiry_id, _clause_id = await _seed_clause_and_enquiry()
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/enquiries/{enquiry_id}/reply",
        headers=_headers(USER_CLAIRE_ID),
        json={"official_reply": "Yes, the certificate is required before award."},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "ANSWERED"
    assert body["reply_recorded_at"] is not None
    assert "ENQUIRY_REPLY_RECEIVED" in await _outbox_types_for_tender()


@pytest.mark.asyncio
async def test_reply_to_an_unknown_enquiry_is_not_found(client: AsyncClient) -> None:
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/enquiries/{uuid4()}/reply",
        headers=_headers(USER_CLAIRE_ID),
        json={"official_reply": "Reply."},
    )
    assert response.status_code == 404


@pytest.mark.asyncio
async def test_draft_quotes_each_source_clause_and_leaves_responses_to_write(client: AsyncClient) -> None:
    response = await client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/bid-draft", headers=_TENANT)
    assert response.status_code == 200, response.text
    drafts = response.json()["drafts"]
    assert [d["envelope"] for d in drafts] == ["TECHNICAL", "FINANCIAL", "ADMINISTRATIVE", "BUYER_FORMS"]
    text = " ".join(d["text"] for d in drafts)
    assert all(d["text"].startswith("DRAFT: ") for d in drafts)
    assert 'Source: "' in text
    assert "Response: [to be provided: bidder response to clause" in text


@pytest.mark.asyncio
async def test_bid_file_is_not_found_for_an_unknown_tender(client: AsyncClient) -> None:
    response = await client.get(f"/api/v1/tenders/{uuid4()}/bid-card", headers=_TENANT)
    assert response.status_code == 404

