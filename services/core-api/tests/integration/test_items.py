"""Item breakdown: official lots, uploaded documents, the human Confirm gate, against live postgres."""

from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient, Response
import pytest
from sqlalchemy import select

from app.db.models import AuditLog, BoqItem, OutboxEvent
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import _import, _observed, _post, baseline, client  # noqa: F401

LOTS = [
    {"item_code": "LOT-0001", "description": "Pumps", "quantity": "4", "unit": "C62", "cpv_code": "42122000"},
    {"item_code": "LOT-0002", "description": "Valves", "quantity": None, "unit": None, "cpv_code": None},
]
PLACE = [{"country": "FR", "city": "Lyon", "postal_code": "69001", "nuts": "FRK26"}]
TEXT = b"Item 1: Submersible sewage pump, 12 units. The pump shall hold ISO 9001:2015.\n"
QUOTE = "Item 1: Submersible sewage pump, 12 units."
CERT_QUOTE = "The pump shall hold ISO 9001:2015."


def _headers(key: str | None = None, actor: UUID = USER_CLAIRE_ID) -> dict[str, str]:
    return {"X-Tenant-ID": str(TENANT_CYRKIL_ID), "X-Actor-ID": str(actor), "Idempotency-Key": key or f"itm-{uuid4()}"}


async def _items(client: AsyncClient, tender_id: Any) -> dict[str, Any]:
    response = await client.get(f"/api/v1/tenders/{tender_id}/items", headers=_headers())
    assert response.status_code == 200, response.text
    return response.json()


async def _upload(client: AsyncClient, tender_id: Any, name: str = "spec.txt", data: bytes = TEXT) -> Response:
    return await client.post(
        f"/api/v1/tenders/{tender_id}/documents", params={"filename": name}, content=data, headers=_headers()
    )


def _field(value: str, version_id: str, quote: str | None) -> dict[str, Any]:
    citation = quote and {"document_version_id": version_id, "page": 1, "clause_ref": "Item 1", "verbatim_quote": quote}
    return {"value": value, "citation": citation, "verification_status": "VERIFIED" if citation else "NEEDS_REVIEW"}


async def _extracted(client: AsyncClient, tender_id: Any) -> dict[str, Any]:
    """Uploads TEXT and stores one item with a good certificate, an invented quote and an uncited one."""
    doc = (await _upload(client, tender_id)).json()
    version = doc["document_version_id"]
    item = {
        "description": _field("Submersible sewage pump", version, QUOTE),
        "quantity": _field("12", version, QUOTE),
        "unit": _field("units", version, "twelve units exactly"),
        "specifications": [],
        "certificates": [
            _field("ISO 9001:2015", version, CERT_QUOTE),
            _field("ISO 14001:2015", version, "Holds ISO 14001:2015."),
            _field("CE", version, None),
        ],
    }
    stored = await client.post(
        f"/api/v1/tenders/{tender_id}/documents/{doc['document_id']}/items",
        json={"items": [item], "provider": "test"},
        headers=_headers(),
    )
    assert stored.json()["items_created"] == 1, stored.text
    return next(i for i in (await _items(client, tender_id))["items"] if i["source"] == "DOCUMENT")


async def _confirm(client: AsyncClient, tender_id: Any, item: dict[str, Any], **headers: Any) -> Response:
    return await client.post(
        f"/api/v1/tenders/{tender_id}/items/{item['id']}/confirm",
        json={"hs_code": item["hs_code"]},
        headers=_headers(**headers),
    )


@pytest.mark.asyncio
async def test_import_makes_one_item_per_lot_and_corrigendum_carries_them(client: AsyncClient) -> None:
    tender_id = (await _import(client, items=LOTS, delivery_place=PLACE))["tender_id"]
    data = await _items(client, tender_id)
    assert [(i["item_code"], i["quantity"] and float(i["quantity"]), i["unit"], i["source"]) for i in data["items"]] == [
        ("LOT-0001", 4.0, "C62", "OFFICIAL_NOTICE"),
        ("LOT-0002", None, None, "OFFICIAL_NOTICE"),
    ]
    assert data["delivery_place"] == PLACE

    changed = [{**LOTS[0], "quantity": "6"}, LOTS[1]]
    observed = _observed("CORRIGENDUM", items=changed, delivery_place=PLACE)
    assert (await _post(client, tender_id, observed)).json()["action"] == "NEW_VERSION"
    after = await _items(client, tender_id)
    assert after["version_number"] == 2 and after["delivery_place"] == PLACE
    assert [i["quantity"] and float(i["quantity"]) for i in after["items"]] == [6.0, None]


@pytest.mark.asyncio
async def test_source_without_items_keeps_an_honest_placeholder(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    [item] = (await _items(client, tender_id))["items"]
    assert (item["source"], item["quantity"], item["unit"], item["required_certs"]) == ("PLACEHOLDER", None, None, [])
    assert (await _confirm(client, tender_id, item)).status_code == 409


@pytest.mark.asyncio
async def test_unconfirmed_certificates_never_drive_compliance(client: AsyncClient) -> None:
    item = await _extracted(client, TENDER_SEED_ID)
    assert item["verification_status"] == "NEEDS_REVIEW" and item["required_certs"] == []
    assert float(item["quantity"]) == 12 and item["unit"] is None  # the unit's quote is not in the document
    assert [c["verification_status"] for c in item["certificates"]] == ["VERIFIED", "NEEDS_REVIEW", "NEEDS_REVIEW"]
    assert item["compliance"] and {c["status"] for c in item["compliance"]} == {"NOT_ASSESSED"}

    key = f"confirm-{uuid4()}"
    confirmed = await _confirm(client, TENDER_SEED_ID, item, key=key)
    assert confirmed.status_code == 200, confirmed.text
    body = confirmed.json()
    assert body["verification_status"] == "VERIFIED" and body["required_certs"] == ["ISO 9001:2015"]
    assert "NOT_ASSESSED" not in {c["status"] for c in body["compliance"]}
    assert (await _confirm(client, TENDER_SEED_ID, item, key=key)).json() == body

    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        entity = UUID(item["id"])
        audit = await session.execute(select(AuditLog.actor_id).where(AuditLog.entity_id == entity))
        events = await session.execute(
            select(OutboxEvent.payload_json).where(OutboxEvent.event_type == "ITEM_CONFIRMED")
        )
        assert list(audit.scalars()) == [USER_CLAIRE_ID]
        assert [e["item_code"] for e in events.scalars()] == [item["item_code"]]
        assert (await session.get(BoqItem, entity)).confirmed_by == USER_CLAIRE_ID


@pytest.mark.asyncio
async def test_unknown_actor_cannot_confirm_and_garbage_pdf_is_refused(client: AsyncClient) -> None:
    item = await _extracted(client, TENDER_SEED_ID)
    assert (await _confirm(client, TENDER_SEED_ID, item, actor=uuid4())).status_code == 403
    pdf = await _upload(client, TENDER_SEED_ID, "spec.pdf", b"%PDF-1.7")
    assert pdf.status_code == 422 and pdf.json()["detail"]["code"] == "UNREADABLE_DOCUMENT"
    again = (await _upload(client, TENDER_SEED_ID)).json()
    assert again["already_uploaded"] and again["items_extracted"] == 1
