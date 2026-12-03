"""Supply options, origin eligibility and the requirements checklist on the seed tender, against live cyrkil-postgres."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient
import pytest
from sqlalchemy import delete

from app.db.models import OriginEligibility
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401

_TENANT = {"X-Tenant-ID": str(TENANT_CYRKIL_ID)}
_TEST_COUNTRY = "KE"  # a country no seed rule records; cleared before each run so the suite is rerunnable


def _headers(key: str | None = None) -> dict[str, str]:
    return {**_TENANT, "X-Actor-ID": str(USER_CLAIRE_ID), "Idempotency-Key": key or f"sr-{uuid4()}"}


async def _clear_origin_rule(country: str) -> None:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        await session.execute(
            delete(OriginEligibility).where(
                OriginEligibility.tender_id == TENDER_SEED_ID, OriginEligibility.country == country
            )
        )
        await session.commit()


def _option_body(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "label": "Sea freight via Mombasa",
        "origin_country": _TEST_COUNTRY,
        "currency": "EUR",
        "basis": "ESTIMATE",
        "ship_on": "2026-08-01",
        "transit_days": 30,
        "cost_lines": [
            {"kind": "FREIGHT", "amount": "1200.00", "note": "Quote from forwarder"},
            {"kind": "DUTY", "amount": "150.5000", "note": "Entered from the official tariff"},
        ],
    }
    body.update(overrides)
    return body


async def _ranked(client: AsyncClient, option_id: str, required_by: str | None = None) -> dict[str, Any]:
    params = {"required_by": required_by} if required_by else {}
    response = await client.get(f"/api/v1/tenders/{TENDER_SEED_ID}/supply-options", headers=_TENANT, params=params)
    assert response.status_code == 200, response.text
    return next(row for row in response.json()["options"] if row["option"]["id"] == option_id)


@pytest.mark.asyncio
async def test_option_lines_are_labelled_as_user_entered_and_keep_their_basis(client: AsyncClient) -> None:
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/supply-options", headers=_headers(), json=_option_body()
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["basis"] == "ESTIMATE"
    assert {line["source"] for line in body["cost_lines"]} == {"USER_ENTERED"}
    assert any(line["kind"] == "DUTY" for line in body["cost_lines"])


@pytest.mark.asyncio
async def test_origin_without_a_rule_is_not_published_and_unranked(client: AsyncClient) -> None:
    await _clear_origin_rule(_TEST_COUNTRY)
    created = (await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/supply-options", headers=_headers(), json=_option_body())).json()
    row = await _ranked(client, created["id"])
    assert row["origin_status"] == "NOT_PUBLISHED"
    assert row["rank"] is None
    assert row["landed_total"] == "1350.5000"


@pytest.mark.asyncio
async def test_recording_an_eligible_origin_ranks_the_option_and_flags_arrival(client: AsyncClient) -> None:
    await _clear_origin_rule(_TEST_COUNTRY)
    created = (await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/supply-options", headers=_headers(), json=_option_body())).json()
    rule = await client.put(
        f"/api/v1/tenders/{TENDER_SEED_ID}/origin-eligibility/{_TEST_COUNTRY}",
        headers=_headers(),
        json={"eligible": True, "source_note": "Tender section 2.1, bidder origin list"},
    )
    assert rule.status_code == 200, rule.text

    row = await _ranked(client, created["id"], required_by="2026-08-15")
    assert row["origin_status"] == "ELIGIBLE"
    assert row["rank"] is not None
    assert row["arrival_on"] == "2026-08-31"
    assert row["arrives_before_required"] is False


@pytest.mark.asyncio
async def test_origin_code_must_be_two_upper_case_letters(client: AsyncClient) -> None:
    response = await client.put(
        f"/api/v1/tenders/{TENDER_SEED_ID}/origin-eligibility/ke",
        headers=_headers(),
        json={"eligible": True, "source_note": "Note"},
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_negative_cost_line_is_rejected(client: AsyncClient) -> None:
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/supply-options",
        headers=_headers(),
        json=_option_body(cost_lines=[{"kind": "FREIGHT", "amount": "-1"}]),
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_option_replay_with_the_same_key_returns_the_same_option(client: AsyncClient) -> None:
    key = f"sr-option-{uuid4()}"
    first = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/supply-options", headers=_headers(key), json=_option_body())
    replay = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/supply-options", headers=_headers(key), json=_option_body())
    assert first.status_code == 200 and replay.status_code == 200
    assert replay.json() == first.json()


@pytest.mark.asyncio
async def test_requirement_is_flagged_for_review_until_checked_and_future_checks_are_refused(client: AsyncClient) -> None:
    created = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/requirements",
        headers=_headers(),
        json={"label": "Import licence from ministry", "official_url": "https://example.gov/licences"},
    )
    assert created.status_code == 200, created.text
    requirement = created.json()
    assert requirement["needs_review"] is True
    assert requirement["last_checked_on"] is None

    tomorrow = (datetime.now(UTC) + timedelta(days=1)).date().isoformat()
    future = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/requirements/{requirement['id']}/check",
        headers=_headers(),
        json={"status": "MET", "last_checked_on": tomorrow},
    )
    assert future.status_code == 422

    today = datetime.now(UTC).date().isoformat()
    checked = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/requirements/{requirement['id']}/check",
        headers=_headers(),
        json={"status": "MET", "last_checked_on": today, "official_url": "https://example.gov/licences"},
    )
    assert checked.status_code == 200, checked.text
    assert checked.json()["status"] == "MET"
    assert checked.json()["needs_review"] is False


@pytest.mark.asyncio
async def test_requirement_link_must_be_https(client: AsyncClient) -> None:
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/requirements",
        headers=_headers(),
        json={"label": "Certificate", "official_url": "http://insecure.example/cert"},
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_checking_an_unknown_requirement_is_not_found(client: AsyncClient) -> None:
    today = datetime.now(UTC).date().isoformat()
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/requirements/{uuid4()}/check",
        headers=_headers(),
        json={"status": "OPEN", "last_checked_on": today},
    )
    assert response.status_code == 404


@pytest.mark.asyncio
async def test_unknown_tender_is_not_found(client: AsyncClient) -> None:
    response = await client.get(f"/api/v1/tenders/{uuid4()}/supply-options", headers=_TENANT)
    assert response.status_code == 404
