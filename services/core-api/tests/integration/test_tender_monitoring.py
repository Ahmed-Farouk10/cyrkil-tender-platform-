"""Notice refresh (observed facts -> versions/status) and buyer unification, against live cyrkil-postgres."""

import asyncio
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from decimal import Decimal
import hashlib
import importlib.util
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from httpx import ASGITransport, AsyncClient
import pytest
import pytest_asyncio
from sqlalchemy import create_engine, func, select, text

from app.config import settings
from app.db.models import AuditLog, Buyer, MarketAwardRecord, OutboxEvent, Tender, TenderDocument, TenderVersion
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal, engine
from app.db.urls import psycopg_url
from app.main import app
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID, USER_JEANLUC_ID

TOKEN = "test-dispatch-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
CLOSING = "2027-01-15T23:59:59Z"
DUE = "/api/v1/internal/tenders/due-refresh"


@pytest.fixture(autouse=True)
def baseline(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "outbox_dispatch_token", TOKEN)
    monkeypatch.setattr(settings, "rate_limit_rpm", 10_000)
    reset_trial_to_v1()
    yield
    reset_trial_to_v1()


@pytest_asyncio.fixture
async def client() -> AsyncIterator[AsyncClient]:
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            yield http
    finally:
        await engine.dispose()


async def _import(client: AsyncClient, ref: str | None = None, **overrides: Any) -> dict[str, Any]:
    ref = ref or f"TEST-MON-{uuid4().hex[:10]}"
    response = await client.post(
        "/api/v1/tenders/import",
        headers={
            "X-Tenant-ID": str(TENANT_CYRKIL_ID),
            "X-Actor-ID": str(USER_CLAIRE_ID),
            "Idempotency-Key": f"imp-{uuid4()}",
        },
        json={
            "external_ref": ref,
            "source_portal": "TED_EU",
            "title": "Municipal Water Pumping Station",
            "buyer_name": "TEST-Buyer Lyon",
            "buyer_country": "FR",
            "closing_at_utc": CLOSING,
            "official_source_url": "https://ted.europa.eu/en/notice/-/detail/1-2026",
            **overrides,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _observed(kind: str = "INITIAL", **overrides: Any) -> dict[str, Any]:
    ref = overrides.get("source_notice_ref", f"{kind}-1")
    return {
        "closing_at_utc": CLOSING,
        "closing_time_published": False,
        "timezone_published": False,
        "notice_kind": kind,
        "source_notice_ref": ref,
        "official_url": "https://ted.europa.eu/en/notice/-/detail/2-2026",
        "raw_sha256": hashlib.sha256(ref.encode()).hexdigest(),
        **overrides,
    }


async def _post(
    client: AsyncClient, tender_id: str, observed: dict[str, Any] | None, tenant_id: UUID = TENANT_CYRKIL_ID
):
    return await client.post(
        f"/api/v1/internal/tenders/{tender_id}/observed",
        headers=AUTH,
        json={"tenant_id": str(tenant_id), "observed": observed},
    )


async def _state(tender_id: str) -> tuple[Tender, list[TenderVersion], list[str], list[str]]:
    """Tender, its versions (oldest first), audit actions and outbox event types."""
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        tender = (await session.execute(select(Tender).where(Tender.id == UUID(tender_id)))).scalar_one()
        versions = (
            await session.execute(
                select(TenderVersion)
                .where(TenderVersion.tender_id == tender.id)
                .order_by(TenderVersion.version_number)
            )
        ).scalars()
        actions = (
            await session.execute(
                select(AuditLog.action).where(AuditLog.tender_id == tender.id).order_by(AuditLog.created_at)
            )
        ).scalars()
        events = (
            await session.execute(select(OutboxEvent.event_type).where(OutboxEvent.tender_id == tender.id))
        ).scalars()
        return tender, list(versions), list(actions), list(events)


async def _awards(tender_id: str, tenant_id: UUID = TENANT_CYRKIL_ID) -> list[MarketAwardRecord]:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, tenant_id)
        stmt = select(MarketAwardRecord).where(MarketAwardRecord.tender_id == UUID(tender_id))
        return list((await session.execute(stmt)).scalars())


@pytest.mark.asyncio
async def test_extension_adds_an_extended_version_once(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    observed = _observed("CORRIGENDUM", closing_at_utc="2027-02-20T23:59:59Z")

    first = await _post(client, tender_id, observed)
    assert first.status_code == 200, first.text
    assert first.json()["action"] == "NEW_VERSION" and first.json()["version_number"] == 2
    again = await _post(client, tender_id, observed)
    assert again.json()["action"] == "CHECKED"

    tender, versions, actions, events = await _state(tender_id)
    assert [v.version_number for v in versions] == [1, 2]
    assert versions[1].deadline_status == "EXTENDED"
    assert versions[1].closing_at_utc == datetime(2027, 2, 20, 23, 59, 59, tzinfo=UTC)
    assert tender.status == "NEEDS_REAPPROVAL" and tender.notice_status == "OPEN"
    assert tender.current_version_id == versions[1].id and tender.last_checked_at is not None
    assert actions.count("ADDENDUM_INGESTED") == 1 and events.count("ADDENDUM_INGESTED") == 1
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        doc = (
            await session.execute(select(TenderDocument).where(TenderDocument.tender_version_id == versions[1].id))
        ).scalar_one()
    assert doc.sha256_hash == observed["raw_sha256"]


@pytest.mark.asyncio
async def test_changed_deadline_is_an_addendum_even_without_corrigendum_kind(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    response = await _post(client, tender_id, _observed(closing_at_utc="2027-03-01T23:59:59Z"))
    assert response.json()["action"] == "NEW_VERSION"


@pytest.mark.asyncio
@pytest.mark.parametrize("closing", [CLOSING, None], ids=["same-deadline", "no-deadline-in-notice"])
async def test_corrigendum_keeps_the_deadline(client: AsyncClient, closing: str | None) -> None:
    tender_id = (await _import(client))["tender_id"]
    observed = _observed("CORRIGENDUM", closing_at_utc=closing)
    assert (await _post(client, tender_id, observed)).json()["action"] == "NEW_VERSION"
    assert (await _post(client, tender_id, observed)).json()["action"] == "CHECKED"
    _, versions, _, _ = await _state(tender_id)
    assert len(versions) == 2
    assert versions[1].deadline_status == "ACTIVE" and versions[1].closing_at_utc == versions[0].closing_at_utc


@pytest.mark.asyncio
async def test_unchanged_notice_only_records_the_check(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    before, _, actions_before, _ = await _state(tender_id)
    # A date-only deadline against a timed one on the same day is not a change.
    for observed in (_observed(), _observed(closing_at_utc="2027-01-15T09:00:00Z", closing_time_published=True)):
        assert (await _post(client, tender_id, observed)).json()["action"] == "CHECKED"
    after, versions, actions, _ = await _state(tender_id)
    assert len(versions) == 1 and actions == actions_before
    assert after.last_checked_at is not None
    assert (after.version, after.updated_at) == (before.version, before.updated_at)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("kind", "status", "event"),
    [
        ("CANCELLED", "CANCELLED", "TENDER_NOTICE_CANCELLED"),
        ("ARCHIVED", "CLOSED", "TENDER_NOTICE_CLOSED"),
    ],
)
async def test_cancel_and_archive_change_status_once(client: AsyncClient, kind: str, status: str, event: str) -> None:
    tender_id = (await _import(client))["tender_id"]
    observed = _observed(kind, closing_at_utc="2027-02-01T23:59:59Z")
    first = await _post(client, tender_id, observed)
    assert first.json() == {
        "tender_id": tender_id,
        "action": "STATUS_CHANGED",
        "notice_status": status,
        "version_number": None,
    }
    assert (await _post(client, tender_id, observed)).json()["action"] == "CHECKED"
    tender, versions, actions, events = await _state(tender_id)
    assert tender.notice_status == status and len(versions) == 1
    assert actions.count(event) == 1 and events.count(event) == 1
    verify = await client.get(
        f"/api/v1/tenders/{tender_id}/audit-log/verify", headers={"X-Tenant-ID": str(TENANT_CYRKIL_ID)}
    )
    assert verify.json()["valid"] is True
    exported = await client.post(
        f"/api/v1/tenders/{tender_id}/bids/export",
        headers={
            "X-Tenant-ID": str(TENANT_CYRKIL_ID),
            "X-Actor-ID": str(USER_JEANLUC_ID),
            "Idempotency-Key": f"closed-export-{uuid4()}",
        },
        json={"draft_preview": False},
    )
    assert exported.status_code == 409 and exported.json()["detail"]["code"] == "TENDER_NOT_OPEN"


@pytest.mark.asyncio
async def test_award_is_recorded_and_linked_to_the_tender(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    award = {
        "winner_name": "TEST-Winner SAS",
        "amount": "1599670.50",
        "currency": "EUR",
        "award_date": "2027-02-02",
        "notice_ref": "839466-2026",
    }
    observed = _observed("AWARDED", closing_at_utc=None, award=award)
    assert (await _post(client, tender_id, observed)).json()["notice_status"] == "AWARDED"
    assert (await _post(client, tender_id, observed)).json()["action"] == "CHECKED"
    [record] = await _awards(tender_id)
    assert (record.winner_name, record.awarded_value, record.currency) == (
        "TEST-Winner SAS", Decimal("1599670.5000"), "EUR",
    )
    assert record.award_status == "AWARDED" and record.notice_ref == "839466-2026"
    assert record.quantity_requested is None and record.is_simulated_seed is False
    # The link is tenant data: another tenant sees the public seed rows only.
    assert await _awards(tender_id, uuid4()) == []

    # A corrected amount updates the same record.
    corrected = _observed("AWARDED", source_notice_ref="900000-2026", award={**award, "amount": "1600000"})
    assert (await _post(client, tender_id, corrected)).json()["action"] == "CHECKED"
    [record] = await _awards(tender_id)
    assert record.awarded_value == Decimal("1600000.0000")
    _, _, actions, _ = await _state(tender_id)
    assert actions.count("TENDER_NOTICE_AWARDED") == 1 and actions.count("TENDER_AWARD_UPDATED") == 1


@pytest.mark.asyncio
async def test_list_and_detail_expose_notice_lifecycle_and_award(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    headers = {"X-Tenant-ID": str(TENANT_CYRKIL_ID), "X-Actor-ID": str(USER_CLAIRE_ID)}

    async def read() -> tuple[dict[str, Any], dict[str, Any]]:
        listed = (await client.get("/api/v1/tenders?limit=100", headers=headers)).json()["items"]
        detail = await client.get(f"/api/v1/tenders/{tender_id}", headers=headers)
        assert detail.status_code == 200, detail.text
        return next(i for i in listed if i["id"] == tender_id), detail.json()

    item, detail = await read()
    assert item["notice_status"] == "OPEN" and item["last_checked_at"] is None and item["award"] is None
    assert detail["official_source_url"] == "https://ted.europa.eu/en/notice/-/detail/1-2026"
    assert detail["award_notice_url"] is None

    award = {
        "winner_name": "TEST-Winner SAS",
        "amount": "1500000.5",
        "currency": "EUR",
        "award_date": "2026-11-02",
        "notice_ref": "900000-2026",
    }
    await _post(client, tender_id, _observed("AWARDED", closing_at_utc=None, award=award))

    item, detail = await read()
    for body in (item, detail):
        assert body["notice_status"] == "AWARDED" and body["last_checked_at"] is not None
        assert body["award"] == {
            "notice_ref": "900000-2026",
            "winner_name": "TEST-Winner SAS",
            "awarded_value": "1500000.5000",
            "currency": "EUR",
            "awarded_on": "2026-11-02",
        }
    assert detail["award_notice_url"] == "https://ted.europa.eu/en/notice/-/detail/2-2026"

    other_tenant = {**headers, "X-Tenant-ID": str(uuid4())}
    assert (await client.get(f"/api/v1/tenders/{tender_id}", headers=other_tenant)).status_code == 404


@pytest.mark.asyncio
async def test_awarded_tender_is_not_downgraded_to_closed(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    await _post(client, tender_id, _observed("AWARDED"))
    assert (await _post(client, tender_id, _observed("ARCHIVED"))).json()["notice_status"] == "AWARDED"


@pytest.mark.asyncio
async def test_observed_cannot_cross_tenants_or_touch_the_seed(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    response = await _post(client, tender_id, _observed("CANCELLED"), tenant_id=uuid4())
    assert response.status_code == 404
    tender, _, _, _ = await _state(tender_id)
    assert tender.notice_status == "OPEN" and tender.last_checked_at is None

    seed = await _post(client, str(TENDER_SEED_ID), _observed("CANCELLED"))
    assert seed.status_code == 409


@pytest.mark.asyncio
async def test_due_list_returns_four_columns_for_open_live_tenders(client: AsyncClient) -> None:
    cancelled = (await _import(client))["tender_id"]
    await _post(client, cancelled, _observed("CANCELLED"))
    tender_id = (await _import(client))["tender_id"]

    items = (await client.get(DUE, headers=AUTH)).json()["items"]
    by_id = {item["id"]: item for item in items}
    assert set(by_id[tender_id]) == {"id", "tenant_id", "source_portal", "external_ref"}
    assert by_id[tender_id]["tenant_id"] == str(TENANT_CYRKIL_ID)
    assert cancelled not in by_id and str(TENDER_SEED_ID) not in by_id
    assert len((await client.get(f"{DUE}?limit=1", headers=AUTH)).json()["items"]) == 1
    assert (await client.get(f"{DUE}?limit=51", headers=AUTH)).status_code == 422

    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, uuid4())
        rows = await session.execute(text("SELECT * FROM tenders_due_for_refresh(500)"))
        assert list(rows.keys()) == ["id", "tenant_id", "source_portal", "external_ref"]
        assert len(rows.all()) <= 50
        # The app role itself still sees no other tenant's tenders.
        assert (await session.execute(select(func.count(Tender.id)))).scalar_one() == 0


@pytest.mark.asyncio
async def test_failed_lookup_goes_to_the_back_of_the_queue_without_claiming_a_check(client: AsyncClient) -> None:
    first = (await _import(client))["tender_id"]
    assert (await _post(client, first, None)).json()["action"] == "NOT_OBSERVED"
    tender, _, _, _ = await _state(first)
    assert tender.last_checked_at is None and tender.last_refresh_attempt_at is not None
    second = (await _import(client))["tender_id"]
    order = [item["id"] for item in (await client.get(DUE, headers=AUTH)).json()["items"]]
    if first in order:
        assert order.index(second) < order.index(first)


@pytest.mark.asyncio
async def test_concurrent_observations_create_one_version(client: AsyncClient) -> None:
    tender_id = (await _import(client))["tender_id"]
    observed = _observed("CORRIGENDUM", closing_at_utc="2027-02-20T23:59:59Z")
    responses = await asyncio.gather(*(_post(client, tender_id, observed) for _ in range(4)))
    assert sorted(r.json()["action"] for r in responses) == ["CHECKED", "CHECKED", "CHECKED", "NEW_VERSION"]


@pytest.mark.asyncio
async def test_token_is_required(client: AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    body = {"tenant_id": str(TENANT_CYRKIL_ID), "observed": _observed("CANCELLED")}
    url = f"/api/v1/internal/tenders/{uuid4()}/observed"
    assert (await client.get(DUE)).status_code == 401
    assert (await client.post(url, json=body, headers={"Authorization": "Bearer wrong"})).status_code == 401
    monkeypatch.setattr(settings, "outbox_dispatch_token", "")
    assert (await client.get(DUE, headers=AUTH)).status_code == 503
    assert (await client.post(url, json=body, headers=AUTH)).status_code == 503


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "overrides",
    [
        {"raw_sha256": "abc"},
        {"official_url": "javascript:alert(1)"},
        {"closing_at_utc": "2027-01-15T10:00:00"},
        {"award": {"amount": "-1", "notice_ref": "x"}},
        {"award": {"amount": "NaN", "notice_ref": "x"}},
    ],
)
async def test_malformed_observation_is_rejected(client: AsyncClient, overrides: dict[str, Any]) -> None:
    response = await _post(client, str(uuid4()), _observed("AWARDED", **overrides))
    assert response.status_code == 422, response.text


@pytest.mark.asyncio
async def test_reimport_returns_the_record_and_says_so(client: AsyncClient) -> None:
    first = await _import(client)
    assert first["already_imported"] is False
    again = await _import(client, first["external_ref"], title="Different title")
    assert again["already_imported"] is True and again["created"] is False
    assert again["tender_id"] == first["tender_id"]


@pytest.mark.asyncio
async def test_one_buyer_per_normalized_name_and_country(client: AsyncClient) -> None:
    name = f"TEST-Régie des Eaux {uuid4().hex[:6]}"
    ids = [
        (await _import(client, buyer_name=variant, buyer_country=country))["tender_id"]
        for variant, country in ((name, "FR"), (f"  {name.upper().replace(' ', '   ')} ", "fr"), (name, "BE"))
    ]
    buyers = [(await _state(tender_id))[0].buyer_id for tender_id in ids]
    assert buyers[0] == buyers[1] != buyers[2]


def test_migration_backfill_merges_duplicate_buyers() -> None:
    path = Path(__file__).parents[2] / "alembic" / "versions" / "0010_tender_monitoring.py"
    spec = importlib.util.spec_from_file_location("migration_0010", path)
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)

    admin = create_engine(psycopg_url(settings.database_admin_url))
    tenant = str(TENANT_CYRKIL_ID)
    keep, duplicate, other_country, tender_id = uuid4(), uuid4(), uuid4(), uuid4()
    try:
        with admin.connect() as conn:
            transaction = conn.begin()
            for buyer_id, canonical, legal_name, country, vat in (
                (duplicate, "TEST-A", "  TEST-Straße   Werke ", "DE", None),
                (keep, "TEST-B", "test-strasse werke", "DE", "DE123"),
                (other_country, "TEST-C", "TEST-Straße Werke", "AT", None),
            ):
                conn.execute(
                    text(
                        "INSERT INTO buyers (id, tenant_id, canonical_buyer_id, legal_name, vat_or_siret, country_code) "
                        "VALUES (:i, :t, :c, :n, :v, :cc)"
                    ),
                    {"i": buyer_id, "t": tenant, "c": canonical, "n": legal_name, "v": vat, "cc": country},
                )
            conn.execute(
                text(
                    "INSERT INTO tenders (id, tenant_id, buyer_id, external_ref, source_portal, title, buyer_name, "
                    "buyer_country, sector_code, status, is_simulated_seed, version) VALUES (:i, :t, :b, "
                    "'TEST-BACKFILL', 'TED_EU', 'x', 'x', 'DE', 'x', 'DRAFT', false, 1)"
                ),
                {"i": tender_id, "t": tenant, "b": duplicate},
            )
            migration.merge_duplicate_buyers(conn)
            left = conn.execute(
                text("SELECT id FROM buyers WHERE id IN (:a, :b, :c)"),
                {"a": keep, "b": duplicate, "c": other_country},
            ).scalars().all()
            assert set(left) == {keep, other_country}
            assert conn.execute(text("SELECT buyer_id FROM tenders WHERE id = :i"), {"i": tender_id}).scalar_one() == keep
            transaction.rollback()
    finally:
        admin.dispose()


@pytest.mark.asyncio
async def test_placeholder_buyer_names_are_never_merged(client: AsyncClient) -> None:
    ids = [(await _import(client, buyer_name="Acheteur Public (France)", buyer_country="FR"))["tender_id"] for _ in range(2)]
    buyers = [(await _state(tender_id))[0].buyer_id for tender_id in ids]
    assert buyers[0] != buyers[1]
