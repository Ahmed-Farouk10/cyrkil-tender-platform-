"""Executive brief on the seed tender, against live cyrkil-postgres: assembly, role gate, hide/add validation, approval
that stores a PDF version, and an addendum that sends an approved brief back for approval."""

import hashlib
from typing import Any
from uuid import UUID, uuid4

from httpx import AsyncClient
import pytest
from sqlalchemy import select

from app.db.models import TenderClause, Tender
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.seed.trial_seed import SUPPLIER_AQUACORE_ID, TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID, USER_JEANLUC_ID
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401, F811

_TENANT = {"X-Tenant-ID": str(TENANT_CYRKIL_ID)}
BRIEF = f"/api/v1/tenders/{TENDER_SEED_ID}/exec-brief"


def _headers(actor: UUID = USER_CLAIRE_ID, key: str | None = None) -> dict[str, str]:
    return {**_TENANT, "X-Actor-ID": str(actor), "Idempotency-Key": key or f"eb-{uuid4()}"}


def _addendum() -> dict[str, Any]:
    return {
        "addendum_ref": f"EB-COR-{uuid4().hex[:8]}",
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


def _clear_brief_rows() -> None:
    from sqlalchemy import create_engine, text

    from app.config import settings
    from app.db.urls import psycopg_url

    engine = create_engine(psycopg_url(settings.database_admin_url))
    params = {"tid": str(TENDER_SEED_ID)}
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM exec_briefs WHERE tender_id = :tid"), params)
        conn.execute(text("DELETE FROM document_versions WHERE tender_id = :tid AND source = 'EXEC_BRIEF'"), params)
        conn.execute(
            text(
                "DELETE FROM tender_documents WHERE doc_kind = 'EXEC_BRIEF' AND tender_version_id IN "
                "(SELECT id FROM tender_versions WHERE tender_id = :tid)"
            ),
            params,
        )
    engine.dispose()


@pytest.fixture(autouse=True)
def _fresh_brief(baseline):  # noqa: F811 - requested so this teardown runs before the seed reset in `baseline`
    """reset_trial_to_v1 does not know the brief tables: clear them before each test and again before the reset."""
    _clear_brief_rows()
    yield
    _clear_brief_rows()


async def _current_clause_id() -> UUID:
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        tender = (await session.execute(select(Tender).where(Tender.id == TENDER_SEED_ID))).scalar_one()
        clause = (
            await session.execute(select(TenderClause).where(TenderClause.tender_version_id == tender.current_version_id).limit(1))
        ).scalar_one()
        return clause.id


async def _record_bid(client: AsyncClient) -> None:
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/bid-decision",
        headers=_headers(USER_JEANLUC_ID),
        json={"decision": "BID", "rationale": "Brief test decision.", "supplier_id": str(SUPPLIER_AQUACORE_ID)},
    )
    assert response.status_code == 200, response.text


@pytest.mark.asyncio
async def test_brief_assembles_for_the_seed_tender(client: AsyncClient) -> None:
    response = await client.get(BRIEF, headers=_headers())
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "DRAFT"
    assert body["method"]["CERT_EXPIRY_WARNING_DAYS"] == 90
    assert set(body) >= {"summary", "swot", "hidden", "added", "compliance", "documents", "sign_off", "input_hash"}
    assert all(b["citation"]["ref_id"] for b in body["swot"])
    assert {r["status"] for r in body["compliance"]} <= {"MET", "GAP", "NEEDS_EVIDENCE"}


@pytest.mark.asyncio
async def test_only_the_signatory_can_approve(client: AsyncClient) -> None:
    denied = await client.post(f"{BRIEF}/approve", headers=_headers(USER_CLAIRE_ID))
    assert denied.status_code == 403
    assert denied.json()["detail"]["code"] == "ROLE_NOT_PERMITTED"


@pytest.mark.asyncio
async def test_hide_and_add_refuse_unknown_bullets_and_citations(client: AsyncClient) -> None:
    hidden = await client.post(
        f"{BRIEF}/hide", headers=_headers(), json={"code": "NO_SUCH_RULE", "ref_id": str(uuid4()), "reason": "Not relevant"}
    )
    assert hidden.status_code == 422
    assert hidden.json()["detail"]["code"] == "BULLET_NOT_FOUND"

    added = await client.post(
        f"{BRIEF}/add", headers=_headers(), json={"quadrant": "THREAT", "text": "Buyer is slow to pay", "citation_ref": str(uuid4())}
    )
    assert added.status_code == 422
    assert added.json()["detail"]["code"] == "CITATION_NOT_FOUND"


@pytest.mark.asyncio
async def test_added_point_cites_a_clause_and_renders_as_pdf_and_source(client: AsyncClient) -> None:
    clause_id = await _current_clause_id()
    added = await client.post(
        f"{BRIEF}/add",
        headers=_headers(),
        json={"quadrant": "THREAT", "text": "Confirm the efficiency class with the buyer.", "citation_ref": str(clause_id)},
    )
    assert added.status_code == 200, added.text
    assert added.json()["added"][0]["citation_ref"] == str(clause_id)

    pdf = await client.get(f"{BRIEF}.pdf", headers=_headers())
    assert pdf.status_code == 200, pdf.text
    assert pdf.content.startswith(b"%PDF")
    source = await client.get(f"{BRIEF}.typ?lang=fr", headers=_headers())
    assert source.status_code == 200
    assert "Confirm the efficiency class" in source.text


@pytest.mark.asyncio
async def test_approve_stores_a_pdf_version_and_an_addendum_sends_it_back(client: AsyncClient) -> None:
    await _record_bid(client)
    approved = await client.post(f"{BRIEF}/approve", headers=_headers(USER_JEANLUC_ID))
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "APPROVED"
    version_id = approved.json()["document_version_id"]

    current = await client.get(BRIEF, headers=_headers())
    assert current.json()["status"] == "APPROVED"
    assert current.json()["sign_off"]["document_version_id"] == version_id

    ingest = await client.post(f"/api/v1/tenders/{TENDER_SEED_ID}/addenda/ingest", headers=_headers(), json=_addendum())
    assert ingest.status_code == 200, ingest.text

    after = await client.get(BRIEF, headers=_headers())
    assert after.json()["status"] == "NEEDS_REAPPROVAL"
    assert all(row["stale"] for row in after.json()["compliance"])
