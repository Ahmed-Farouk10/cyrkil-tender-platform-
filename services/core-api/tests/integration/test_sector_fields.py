"""Technical figures through the normal API, with PostgreSQL and tenant RLS."""

import asyncio
from uuid import UUID, uuid4

from httpx import AsyncClient
import pytest
from sqlalchemy import select, text

from app.db.models import AuditLog, DocumentChunk, OutboxEvent, TenderDocument, TenderSectorField
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENANT_RIVAL_ID, TENDER_SEED_ID, TENDER_V1_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401

TENDER = f"/api/v1/tenders/{TENDER_SEED_ID}"
SECTOR = f"{TENDER}/sector-fields"


def headers(key: str | None = None) -> dict[str, str]:
    return {
        "X-Tenant-ID": str(TENANT_CYRKIL_ID),
        "X-Actor-ID": str(USER_CLAIRE_ID),
        "Idempotency-Key": key or str(uuid4()),
    }


@pytest.mark.asyncio
async def test_upload_version_review_provenance_and_brief(client: AsyncClient) -> None:
    upload = await client.post(
        f"{TENDER}/documents", params={"filename": "spec.txt"}, headers=headers(),
        content="Technical schedules\fInstalled power: 1 250,5 kW. Voltage: 400 V.",
    )
    assert upload.status_code == 200, upload.text
    fields = (await client.get(SECTOR, headers=headers())).json()["fields"]
    power = next(row for row in fields if row["field"] == "POWER_MW")
    voltage = next(row for row in fields if row["field"] == "VOLTAGE_KV")
    assert (power["value"], power["page"], power["verbatim_quote"], power["status"]) == (
        "1.2505", 2, "1 250,5 kW", "NEEDS_REVIEW",
    )
    assert (await client.get(f"{SECTOR}/{power['id']}/source", headers=headers())).json() == {
        "document_name": "spec.txt", "page": 2, "text": "Installed power: 1 250,5 kW. Voltage: 400 V.",
    }

    updated = await client.post(
        f"{TENDER}/documents/{power['document_version_id']}/versions",
        params={"filename": "corrected.txt"}, headers={**headers(), "X-Change-Note": "Revised flow rate"},
        content="Nominal flow: 700 m3/h.",
    )
    assert updated.status_code == 200, updated.text
    assert any(
        row["field"] == "FLOW_M3H" and row["document_version_id"] == updated.json()["id"]
        for row in (await client.get(SECTOR, headers=headers())).json()["fields"]
    )

    point = {"quadrant": "STRENGTH", "text": "Installed power is stated", "citation_ref": power["id"]}
    assert (await client.post(f"{TENDER}/exec-brief/add", headers=headers(), json=point)).status_code == 422
    review_url = f"{SECTOR}/{power['id']}/review"
    same_key = headers()
    first, retry = await asyncio.gather(*(
        client.post(review_url, headers=same_key, json={"status": "CONFIRMED"}) for _ in range(2)
    ))
    assert first.status_code == retry.status_code == 200, first.text
    assert first.json() == retry.json()
    assert first.json()["confirmed_by"] == str(USER_CLAIRE_ID)
    assert first.json()["confirmed_at"]
    for review_headers in (same_key, headers()):
        conflict = await client.post(review_url, headers=review_headers, json={"status": "REJECTED"})
        assert conflict.status_code == 409

    rejected = await client.post(f"{SECTOR}/{voltage['id']}/review", headers=headers(), json={"status": "REJECTED"})
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["status"] == "REJECTED"
    extracted = await client.post(f"{SECTOR}/extract", headers=headers())
    assert extracted.status_code == 200, extracted.text
    assert {row["status"] for row in extracted.json()["fields"]} == {"NEEDS_REVIEW", "CONFIRMED", "REJECTED"}
    assert len(extracted.json()["fields"]) == 3

    added = await client.post(f"{TENDER}/exec-brief/add", headers=headers(), json=point)
    assert added.status_code == 200, added.text
    sources = added.json()["confirmed_sector_fields"]
    assert [(source["id"], source["page"], source["verbatim_quote"]) for source in sources] == [
        (power["id"], 2, "1 250,5 kW"),
    ]
    assert (await client.get(f"{TENDER}/audit-log/verify", headers=headers())).json()["valid"] is True

    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        action = "SECTOR_FIELD_REVIEWED"
        records = (await session.scalars(select(AuditLog).where(AuditLog.action == action))).all()
        events = (await session.scalars(select(OutboxEvent).where(OutboxEvent.event_type == action))).all()
        assert {str(row.entity_id) for row in records} == {power["id"], voltage["id"]}
        assert {row.payload_json["entity_id"] for row in events} == {power["id"], voltage["id"]}
        assert len(records) == len(events) == 2

        enabled, forced = (await session.execute(text(
            "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'tender_sector_fields'::regclass"
        ))).one()
        assert enabled and forced
        await set_tenant_context(session, TENANT_RIVAL_ID)
        assert await session.get(TenderSectorField, UUID(power["id"])) is None

    rival = {**headers(), "X-Tenant-ID": str(TENANT_RIVAL_ID)}
    assert (await client.get(f"{SECTOR}/{power['id']}/source", headers=rival)).status_code == 404


@pytest.mark.asyncio
async def test_extracts_from_legacy_chunks_without_renumbering_pages(client: AsyncClient) -> None:
    document_id = uuid4()
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        session.add(TenderDocument(
            id=document_id, tenant_id=TENANT_CYRKIL_ID, tender_version_id=TENDER_V1_ID,
            filename="legacy.txt", doc_kind="BYOT_UPLOAD", sha256_hash=uuid4().hex * 2, storage_uri="legacy://test",
        ))
        await session.flush()
        session.add(DocumentChunk(
            id=uuid4(), tenant_id=TENANT_CYRKIL_ID, tender_version_id=TENDER_V1_ID, document_id=document_id,
            chunk_index=0, page=7, text="Hauteur manométrique : 12 m.",
        ))
        await session.commit()

    assert (await client.get(SECTOR, headers=headers())).json()["fields"] == []
    for _ in range(2):
        result = await client.post(f"{SECTOR}/extract", headers=headers())
        assert result.status_code == 200, result.text
        field, = result.json()["fields"]
        assert (field["field"], field["value"], field["page"]) == ("HEAD_M", "12.0000", 7)

    source = await client.get(f"{SECTOR}/{field['id']}/source", headers=headers())
    assert source.json() == {"document_name": "legacy.txt", "page": 7, "text": "Hauteur manométrique : 12 m."}
