"""Document version history on the seed tender: versions are kept, a changed file sends approved sections back for
review, and reviewers must be validated users. Runs against live cyrkil-postgres."""

from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient
import pytest
from sqlalchemy import delete, select

from app.db.models import BidSection
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401

_TENANT = {"X-Tenant-ID": str(TENANT_CYRKIL_ID)}


def _headers(key: str | None = None) -> dict[str, str]:
    return {**_TENANT, "X-Actor-ID": str(USER_CLAIRE_ID), "Idempotency-Key": key or f"dh-{uuid4()}"}


def _version_body(name: str, text: str, sha_seed: str, note: str = "Corrected delivery clause") -> dict[str, Any]:
    return {
        "document_name": name,
        "source": "Official portal",
        "change_note": note,
        "sha256": (sha_seed * 64)[:64],
        "extracted_text": text,
    }


async def _insert_approved_section(section_key: str) -> None:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        session.add(
            BidSection(
                id=uuid4(),
                tenant_id=TENANT_CYRKIL_ID,
                tender_id=TENDER_SEED_ID,
                section_key=section_key,
                status="APPROVED",
            )
        )
        await session.commit()


async def _remove_section(section_key: str) -> None:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        await session.execute(
            delete(BidSection).where(BidSection.tender_id == TENDER_SEED_ID, BidSection.section_key == section_key)
        )
        await session.commit()


async def _section_status(section_key: str) -> str:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        row = (
            await session.execute(
                select(BidSection.status).where(BidSection.tender_id == TENDER_SEED_ID, BidSection.section_key == section_key)
            )
        ).scalar_one()
        return row


@pytest.mark.asyncio
async def test_each_document_numbers_its_versions_and_keeps_all_of_them(client: AsyncClient) -> None:
    name = f"Notice {uuid4()}"
    first = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=_version_body(name, "A\nB", "1"))
    second = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=_version_body(name, "A\nC", "2"))
    assert first.status_code == 200 and second.status_code == 200, second.text
    assert (first.json()["version_number"], second.json()["version_number"]) == (1, 2)
    assert first.json()["is_current"] is False

    listed = (await client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_TENANT)).json()["versions"]
    assert sum(1 for v in listed if v["document_name"] == name) == 2


@pytest.mark.asyncio
async def test_compare_shows_the_deterministic_line_diff(client: AsyncClient) -> None:
    name = f"Notice {uuid4()}"
    v1 = (await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=_version_body(name, "Delivery 30 days\nPrice EUR", "1"))).json()
    v2 = (await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=_version_body(name, "Delivery 45 days\nPrice EUR", "2"))).json()
    response = await client.get(
        f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions/compare",
        headers=_TENANT,
        params={"from_version_id": v1["id"], "to_version_id": v2["id"]},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["added"], body["removed"]) == (1, 1)
    assert body["content_changed"] is True
    assert {"op": "ADDED", "text": "Delivery 45 days"} in body["lines"]


@pytest.mark.asyncio
async def test_compare_refuses_versions_without_text_and_versions_of_other_documents(client: AsyncClient) -> None:
    name = f"Notice {uuid4()}"
    with_text = (await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=_version_body(name, "A", "1"))).json()
    scanned = _version_body(name, "", "2")
    scanned["extracted_text"] = None
    no_text = (await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=scanned)).json()
    other = (await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=_version_body(f"Other {uuid4()}", "A", "3"))).json()

    no_text_response = await client.get(
        f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions/compare",
        headers=_TENANT,
        params={"from_version_id": with_text["id"], "to_version_id": no_text["id"]},
    )
    assert no_text_response.status_code == 422

    other_response = await client.get(
        f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions/compare",
        headers=_TENANT,
        params={"from_version_id": with_text["id"], "to_version_id": other["id"]},
    )
    assert other_response.status_code == 422


@pytest.mark.asyncio
async def test_making_a_changed_version_current_sends_approved_sections_for_review_and_keeps_history(client: AsyncClient) -> None:
    name = f"Notice {uuid4()}"
    section_key = f"p10-{uuid4()}"
    await _insert_approved_section(section_key)
    try:
        v1 = (await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=_version_body(name, "A", "1"))).json()
        first = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions/{v1['id']}/make-current", headers=_headers())
        assert first.status_code == 200, first.text
        assert first.json()["reapproval_required_sections"] == []  # no earlier current version: nothing to re-review
        assert await _section_status(section_key) == "APPROVED"

        v2 = (await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=_version_body(name, "B", "2"))).json()
        second = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions/{v2['id']}/make-current", headers=_headers())
        assert second.status_code == 200, second.text
        assert section_key in second.json()["reapproval_required_sections"]
        assert await _section_status(section_key) == "NEEDS_REAPPROVAL"

        listed = (await client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_TENANT)).json()["versions"]
        mine = [v for v in listed if v["document_name"] == name]
        assert [v["is_current"] for v in sorted(mine, key=lambda v: v["version_number"])] == [False, True]
    finally:
        await _remove_section(section_key)


@pytest.mark.asyncio
async def test_making_the_same_content_current_again_sends_nothing_for_review(client: AsyncClient) -> None:
    name = f"Notice {uuid4()}"
    section_key = f"p10-{uuid4()}"
    await _insert_approved_section(section_key)
    try:
        v1 = (await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=_version_body(name, "A", "1"))).json()
        v2 = (await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=_version_body(name, "A", "1", note="Same file re-saved"))).json()
        await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions/{v1['id']}/make-current", headers=_headers())
        same = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions/{v2['id']}/make-current", headers=_headers())
        assert same.status_code == 200, same.text
        assert same.json()["reapproval_required_sections"] == []
        assert await _section_status(section_key) == "APPROVED"
    finally:
        await _remove_section(section_key)


@pytest.mark.asyncio
async def test_assigning_a_reviewer_requires_a_known_section_and_a_validated_user(client: AsyncClient) -> None:
    section_key = f"p10-{uuid4()}"
    await _insert_approved_section(section_key)
    try:
        ok = await client.put(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bid-sections/{section_key}/reviewer",
            headers=_headers(),
            json={"reviewer_id": str(USER_CLAIRE_ID)},
        )
        assert ok.status_code == 200, ok.text
        assert ok.json()["assigned_reviewer_id"] == str(USER_CLAIRE_ID)

        unknown_user = await client.put(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bid-sections/{section_key}/reviewer",
            headers=_headers(),
            json={"reviewer_id": str(uuid4())},
        )
        assert unknown_user.status_code == 422

        unknown_section = await client.put(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bid-sections/no-such-section/reviewer",
            headers=_headers(),
            json={"reviewer_id": str(USER_CLAIRE_ID)},
        )
        assert unknown_section.status_code == 404
    finally:
        await _remove_section(section_key)


@pytest.mark.asyncio
async def test_version_with_a_malformed_hash_is_rejected(client: AsyncClient) -> None:
    body = _version_body(f"Notice {uuid4()}", "A", "1")
    body["sha256"] = "not-a-hash"
    response = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(), json=body)
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_version_replay_with_the_same_key_returns_the_same_version(client: AsyncClient) -> None:
    key = f"dh-replay-{uuid4()}"
    body = _version_body(f"Notice {uuid4()}", "A", "1")
    first = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(key), json=body)
    replay = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/document-versions", headers=_headers(key), json=body)
    assert first.status_code == 200 and replay.status_code == 200
    assert replay.json() == first.json()
