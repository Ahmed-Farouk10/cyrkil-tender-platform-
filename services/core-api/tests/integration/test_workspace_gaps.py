"""Workspace gaps on the seed tenant, against live cyrkil-postgres: private tender items, quote basis and the quote list,
the rates echoed by a comparison, confirmed supply options that need a quote reference, the addenda list, and an uploaded
file recorded as the next version of a document."""

import hashlib
from typing import Any
from urllib.parse import quote
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient

from app.seed.trial_seed import SUPPLIER_AQUACORE_ID, TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID
from tests.integration.test_bid_file import _clear_rfqs
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401
from tests.pdf_builder import pdf_with_text

_TENANT = {"X-Tenant-ID": str(TENANT_CYRKIL_ID)}


def _headers(key: str | None = None) -> dict[str, str]:
    return {**_TENANT, "X-Actor-ID": str(USER_CLAIRE_ID), "Idempotency-Key": key or f"wg-{uuid4()}"}


def _private_body(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "title": "Pumps for the pilot plant",
        "buyer_name": "Regional water board",
        "buyer_country": "FR",
        "sector_code": "electrical",
    }
    body.update(overrides)
    return body


def _addendum() -> dict[str, Any]:
    """A corrigendum for the seed tender, shaped like the ones the reminders tests ingest."""
    return {
        "addendum_ref": f"WG-COR-{uuid4().hex[:8]}",
        "closing_at_utc": "2027-01-01T11:00:00Z",
        "buyer_timezone": "Europe/Paris",
        "closing_time_published": True,
        "timezone_published": True,
        "enquiry_deadline_utc": "2026-12-22T16:00:00Z",
        "official_source_url": "https://ted.europa.eu/en/notice/-/detail/418920-2026-COR1",
        "changes_summary": ["Efficiency class raised to IE4."],
        "document_filename": "cor1.html",
        "document_sha256": hashlib.sha256(uuid4().bytes).hexdigest(),
    }


async def _create_rfq(client: AsyncClient) -> str:
    await _clear_rfqs(SUPPLIER_AQUACORE_ID)
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/rfqs", headers=_headers(), json={"supplier_id": str(SUPPLIER_AQUACORE_ID)}
    )
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _quote_body(rfq_id: str, **overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "rfq_id": rfq_id,
        "unit_price": "12.5000",
        "quantity": "10",
        "currency": "EUR",
        "incoterm": "FOB",
        "valid_until": "2030-06-30",
    }
    body.update(overrides)
    return body


@pytest.mark.asyncio
async def test_private_tender_items_are_stored_by_hand_with_their_quantities(client: AsyncClient) -> None:
    items = [
        {"description": "Centrifugal pump, 2-stage", "quantity": "40", "unit": "UNIT"},
        {"description": "Spare seal kit"},
    ]
    created = await client.post("/api/v1/private-tenders", headers=_headers(), json=_private_body(items=items))
    assert created.status_code == 200, created.text

    listed = await client.get(f"/api/v1/tenders/{created.json()['tender_id']}/items", headers=_TENANT)
    assert listed.status_code == 200, listed.text
    rows = {row["description"]: row for row in listed.json()["items"]}
    assert set(rows) == {"Centrifugal pump, 2-stage", "Spare seal kit"}
    assert rows["Centrifugal pump, 2-stage"]["source"] == "MANUAL"
    assert rows["Centrifugal pump, 2-stage"]["quantity"] == "40.0000"
    assert rows["Centrifugal pump, 2-stage"]["unit"] == "UNIT"
    # Nothing was entered for the second line, so nothing is invented for it.
    assert rows["Spare seal kit"]["quantity"] is None and rows["Spare seal kit"]["unit"] is None


@pytest.mark.asyncio
async def test_private_tender_item_with_a_zero_quantity_is_refused_before_anything_is_written(client: AsyncClient) -> None:
    response = await client.post(
        "/api/v1/private-tenders",
        headers=_headers(),
        json=_private_body(items=[{"description": "Pump", "quantity": "0"}]),
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_quote_defaults_to_estimate_and_a_confirmed_quote_needs_its_reference(client: AsyncClient) -> None:
    rfq_id = await _create_rfq(client)
    no_ref = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/quotes", headers=_headers(), json=_quote_body(rfq_id, basis="CONFIRMED")
    )
    assert no_ref.status_code == 422, no_ref.text

    estimate = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/quotes", headers=_headers(), json=_quote_body(rfq_id))
    assert estimate.status_code == 200, estimate.text
    assert estimate.json()["basis"] == "ESTIMATE" and estimate.json()["quote_ref"] is None

    confirmed = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/quotes",
        headers=_headers(),
        json=_quote_body(rfq_id, basis="CONFIRMED", quote_ref="AQ-2026-0417"),
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["basis"] == "CONFIRMED" and confirmed.json()["quote_ref"] == "AQ-2026-0417"


@pytest.mark.asyncio
async def test_quote_list_is_newest_first_and_names_the_supplier(client: AsyncClient) -> None:
    rfq_id = await _create_rfq(client)
    first = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/quotes", headers=_headers(), json=_quote_body(rfq_id))
    second = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/quotes",
        headers=_headers(),
        json=_quote_body(rfq_id, unit_price="13.0000", basis="CONFIRMED", quote_ref="AQ-2026-0418"),
    )
    assert first.status_code == 200 and second.status_code == 200, (first.text, second.text)

    listed = await client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/quotes", headers=_TENANT)
    assert listed.status_code == 200, listed.text
    rows = listed.json()
    ids = [row["id"] for row in rows]
    assert ids.index(second.json()["id"]) < ids.index(first.json()["id"])
    newest = next(row for row in rows if row["id"] == second.json()["id"])
    assert newest["basis"] == "CONFIRMED" and newest["quote_ref"] == "AQ-2026-0418"
    assert newest["supplier_name"]


@pytest.mark.asyncio
async def test_comparison_echoes_the_rates_it_used_with_the_base_currency(client: AsyncClient) -> None:
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/quotes/compare",
        headers=_TENANT,
        json={"base_currency": "EUR", "rates_to_base": {"USD": "0.9200"}},
    )
    assert response.status_code == 200, response.text
    rates = {row["currency"]: row for row in response.json()["rates_used"]}
    assert rates["EUR"] == {"currency": "EUR", "rate_to_base": "1", "source": "BASE"}
    assert rates["USD"]["rate_to_base"] == "0.9200"
    assert rates["USD"]["source"] == "USER_ENTERED"


@pytest.mark.asyncio
async def test_confirmed_supply_option_without_a_quote_reference_is_refused(client: AsyncClient) -> None:
    body: dict[str, Any] = {
        "label": "Air freight, Shanghai",
        "origin_country": "CN",
        "currency": "USD",
        "basis": "CONFIRMED",
        "cost_lines": [{"kind": "FREIGHT", "amount": "1200.0000"}],
    }
    refused = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/supply-options", headers=_headers(), json=body)
    assert refused.status_code == 422, refused.text

    accepted = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/supply-options",
        headers=_headers(),
        json={**body, "quote_ref": "FWD-88-2026"},
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["quote_ref"] == "FWD-88-2026"

    listed = await client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/supply-options", headers=_TENANT)
    row = next(r for r in listed.json()["options"] if r["option"]["id"] == accepted.json()["id"])
    assert row["landed_total_currency"] == "USD"
    assert row["landed_total"] == "1200.0000"


@pytest.mark.asyncio
async def test_addenda_are_listed_with_their_reference_and_summary(client: AsyncClient) -> None:
    addendum = _addendum()
    ingest = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/addenda/ingest", headers=_headers(), json=addendum)
    assert ingest.status_code == 200, ingest.text

    listed = await client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/addenda", headers=_TENANT)
    assert listed.status_code == 200, listed.text
    addenda = listed.json()
    assert len(addenda) == 1
    assert addenda[0]["version_number"] == 2
    assert addenda[0]["addendum_ref"] == addendum["addendum_ref"]
    assert addenda[0]["change_summary"] == addendum["changes_summary"]


@pytest.mark.asyncio
async def test_uploaded_file_becomes_the_next_version_of_its_document_with_a_server_digest(client: AsyncClient) -> None:
    name = f"Technical spec {uuid4().hex[:6]}"
    v1 = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions",
        headers=_headers(),
        json={
            "document_name": name,
            "source": "Buyer portal",
            "change_note": "Initial copy",
            "sha256": hashlib.sha256(b"v1").hexdigest(),
            "extracted_text": "Delivery 30 days",
        },
    )
    assert v1.status_code == 200, v1.text
    data = pdf_with_text(["Delivery 45 days", "Price EUR 10"])
    note = "Delivery moved to 45 days"

    uploaded = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents/{v1.json()['id']}/versions",
        params={"filename": "spec.pdf"},
        content=data,
        headers={**_headers("wg-upload-1"), "X-Change-Note": quote(note)},
    )
    assert uploaded.status_code == 200, uploaded.text
    body = uploaded.json()
    assert body["version_number"] == 2
    assert body["sha256"] == hashlib.sha256(data).hexdigest()
    assert body["change_note"] == note and body["source"] == "UPLOAD"
    assert body["has_text"] is True
    assert body["file_document_id"] is not None

    original = await client.get(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents/{body['file_document_id']}/file", headers=_TENANT
    )
    assert original.status_code == 200 and original.content == data

    replay = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents/{v1.json()['id']}/versions",
        params={"filename": "spec.pdf"},
        content=data,
        headers={**_headers("wg-upload-1"), "X-Change-Note": quote(note)},
    )
    assert replay.status_code == 200 and replay.json() == body


@pytest.mark.asyncio
async def test_upload_needs_a_change_note_and_a_document_on_the_tender(client: AsyncClient) -> None:
    data = pdf_with_text(["Price EUR 10"])
    blank = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents/{uuid4()}/versions",
        params={"filename": "spec.pdf"},
        content=data,
        headers={**_headers(), "X-Change-Note": quote("   ")},
    )
    assert blank.status_code == 422, blank.text

    unknown = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents/{uuid4()}/versions",
        params={"filename": "spec.pdf"},
        content=data,
        headers={**_headers(), "X-Change-Note": quote("Revised")},
    )
    assert unknown.status_code == 404, unknown.text


@pytest.mark.asyncio
async def test_unknown_tender_has_no_addenda_quotes_or_rates(client: AsyncClient) -> None:
    missing: UUID = uuid4()
    assert (await client.get(f"/api/v1/tenders/{missing}/addenda", headers=_TENANT)).status_code == 404
    assert (await client.get(f"/api/v1/tenders/{missing}/quotes", headers=_TENANT)).status_code == 404
