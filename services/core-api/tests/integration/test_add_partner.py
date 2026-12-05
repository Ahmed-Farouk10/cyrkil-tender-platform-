"""Integration tests for POST /tenders/{tender_id}/partners (manual local partner intake)."""

from uuid import UUID, uuid4

from httpx import ASGITransport, AsyncClient
import pytest
from sqlalchemy import func, select

from app.db.models import AuditLog, LocalPartner, PartnerEvaluation
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal, engine
from app.main import app
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID


@pytest.fixture(autouse=True)
def clean_trial_baseline():
    reset_trial_to_v1()
    yield
    reset_trial_to_v1()


def _headers(tenant_id: UUID = TENANT_CYRKIL_ID, key: str | None = None) -> dict[str, str]:
    headers = {"X-Tenant-ID": str(tenant_id), "X-Actor-ID": str(USER_CLAIRE_ID)}
    if key:
        headers["Idempotency-Key"] = key
    return headers


async def _import_live_tender(client: AsyncClient) -> str:
    ref = f"TEST-TED-{str(uuid4())[:8]}"
    resp = await client.post(
        "/api/v1/tenders/import",
        headers=_headers(key=f"imp-{uuid4()}"),
        json={
            "external_ref": ref,
            "source_portal": "TED_EU",
            "title": "Municipal Water Pumping Station",
            "description": "Supply of centrifugal pumps",
            "buyer_name": "City of Lyon",
            "buyer_country": "FR",
            "sector_code": "42122220-8",
            "hs_code": "8413.70",
            "hs_verification_status": "NEEDS_REVIEW",
            "closing_at_utc": "2027-01-15T23:59:59Z",
            "buyer_timezone": None,
            "closing_time_published": False,
            "timezone_published": False,
            "official_source_url": f"https://ted.europa.eu/en/notice/-/detail/{ref}",
            "clauses": [],
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["tender_id"]


def _payload(**overrides: object) -> dict[str, object]:
    return {
        "legal_name": f"TEST-Rhein Service {str(uuid4())[:6]}",
        # Not the buyer country: the partner must show because it has an evaluation.
        "country": "de",
        "covers": ["Pump installation", " "],
        "certifications": ["ISO 9001:2015"],
        "tax_clearance_expires_at": "2028-12-31",
        **overrides,
    }


@pytest.mark.asyncio
async def test_added_partner_is_scored_as_needs_review_once() -> None:
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            tender_id = await _import_live_tender(client)
            url = f"/api/v1/tenders/{tender_id}/partners"
            payload = _payload()

            assert (await client.post(url, headers=_headers(), json=payload)).status_code == 422

            key = f"par-{uuid4()}"
            first = await client.post(url, headers=_headers(key=key), json=payload)
            assert first.status_code == 201, first.text
            replay = await client.post(url, headers=_headers(key=key), json=payload)
            assert replay.status_code == 201 and replay.json() == first.json()
            reused = await client.post(url, headers=_headers(key=key), json=_payload())
            assert reused.status_code == 409

            scores = await client.get(f"{url}/score", headers=_headers())
            # The FR directory partners are listed too (buyer country); the new one appears exactly once.
            [item] = [i for i in scores.json()["items"] if i["partner_id"] == first.json()["partner_id"]]
            assert sum(i["legal_name"] == payload["legal_name"] for i in scores.json()["items"]) == 1
            assert item["country"] == "DE"
            assert item["sanctions_screening_status"] == "NEEDS_REVIEW"
            assert item["eligible"] is False and item["weighted_score"] is None
            assert item["has_required_license"] is False and item["active_registration"] is False
            assert item["covers"] == ["Pump installation"]
            assert any("ISO 9001:2015" in gap and "NEEDS_REVIEW" in gap for gap in item["missing_gaps"])
            assert any("NEEDS_REVIEW" in r for r in item["disqualification_reasons"])

            partner_id = UUID(item["partner_id"])
            async with AsyncSessionLocal() as session:
                await set_tenant_context(session, TENANT_CYRKIL_ID)
                for model, column in (
                    (PartnerEvaluation, PartnerEvaluation.partner_id),
                    (AuditLog, AuditLog.entity_id),
                ):
                    count = select(func.count(model.id)).where(column == partner_id)
                    assert (await session.execute(count)).scalar_one() == 1
            verify = await client.get(f"/api/v1/tenders/{tender_id}/audit-log/verify", headers=_headers())
            assert verify.json()["valid"] is True
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_client_cannot_clear_sanctions_and_other_tenant_sees_nothing() -> None:
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            url = f"/api/v1/tenders/{TENDER_SEED_ID}/partners"
            created = await client.post(
                url, headers=_headers(key=f"par-{uuid4()}"), json=_payload(sanctions_screening_status="CLEAR")
            )
            assert created.status_code == 201, created.text
            assert created.json()["sanctions_screening_status"] == "NEEDS_REVIEW"
            partner_id = UUID(created.json()["partner_id"])

            flagged = await client.post(
                url, headers=_headers(key=f"par-{uuid4()}"), json=_payload(sanctions_screening_status="FLAGGED")
            )
            assert flagged.json()["sanctions_screening_status"] == "FLAGGED"

            bad = await client.post(url, headers=_headers(key=f"par-{uuid4()}"), json=_payload(country="D1"))
            assert bad.status_code == 422

            other = uuid4()
            assert (await client.get(f"{url}/score", headers=_headers(other))).status_code == 403
            intrude = await client.post(url, headers=_headers(other, f"par-{uuid4()}"), json=_payload())
            assert intrude.status_code == 403

            async with AsyncSessionLocal() as session:
                await set_tenant_context(session, other)
                # No tenant filter on purpose: FORCE RLS alone must hide the row.
                hidden = select(func.count(LocalPartner.id)).where(LocalPartner.id == partner_id)
                assert (await session.execute(hidden)).scalar_one() == 0

        reset_trial_to_v1()
        async with AsyncSessionLocal() as session:
            await set_tenant_context(session, TENANT_CYRKIL_ID)
            left = select(func.count(LocalPartner.id)).where(LocalPartner.legal_name.like("TEST-%"))
            assert (await session.execute(left)).scalar_one() == 0
    finally:
        await engine.dispose()
