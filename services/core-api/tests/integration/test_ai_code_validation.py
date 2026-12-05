"""An AI proposal with an invented HS or CPV code is never stored as the item's code (AI-06, AI-07)."""

from uuid import UUID, uuid4

from httpx import AsyncClient
import pytest
from sqlalchemy import select

from app.db.models import BoqItem
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401


async def _first_item_id(client: AsyncClient) -> str:
    response = await client.get(
        f"/api/v1/tenders/{TENDER_SEED_ID}/items", headers={"X-Tenant-ID": str(TENANT_CYRKIL_ID)}
    )
    assert response.status_code == 200, response.text
    return response.json()["items"][0]["id"]


async def _set_known_hs_code(item_id: str) -> None:
    """Start from a known, verified-looking code: reset_trial does not restore hs_code between runs."""
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        (await session.get(BoqItem, UUID(item_id))).hs_code = "8413.70"
        await session.commit()


@pytest.mark.asyncio
async def test_invented_hs_and_cpv_codes_are_not_stored_as_the_item_codes(client: AsyncClient) -> None:
    # Fails on the unchanged code: the invented HS code 9999.99 is written onto the item and into its proposal.
    item_id = await _first_item_id(client)
    await _set_known_hs_code(item_id)
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/items/{item_id}/match",
        headers={
            "X-Tenant-ID": str(TENANT_CYRKIL_ID),
            "X-Actor-ID": str(USER_CLAIRE_ID),
            "Idempotency-Key": f"hs-{uuid4()}",
        },
        json={
            "proposed_hs_code": "9999.99",
            "proposed_cpv_code": "99999999-9",
            "confidence": 0.9,
            "verbatim_quote": "submersible pump",
            "rationale": "invented by the model",
            "matched_because": [],
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["hs_code"] == "8413.70"

    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        item = await session.get(BoqItem, UUID(item_id))
        stored = item.details_json["hs"]
    assert item.hs_code == "8413.70"
    assert stored["hs_code"] is None and stored["hs_check"] == "INVALID_FORMAT"
    assert stored["cpv_code"] is None and stored["cpv_check"] == "NOT_IN_OFFICIAL_LIST"
