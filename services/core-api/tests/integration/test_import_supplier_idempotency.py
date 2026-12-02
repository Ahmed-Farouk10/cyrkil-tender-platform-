"""Integration tests for Idempotency-Key enforcement on tender import and supplier creation."""

from uuid import UUID, uuid4

from httpx import ASGITransport, AsyncClient
import pytest
from sqlalchemy import func, select

from app.db.models import SupplierEvaluation, Tender
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal, engine
from app.main import app
from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import TENANT_CYRKIL_ID, USER_CLAIRE_ID


@pytest.fixture(autouse=True)
def clean_trial_baseline():
    reset_trial_to_v1()
    yield
    reset_trial_to_v1()


@pytest.mark.asyncio
async def test_tender_import_and_supplier_idempotency() -> None:
    tenant_id = TENANT_CYRKIL_ID
    actor_id = USER_CLAIRE_ID
    external_ref = f"TEST-TED-{str(uuid4())[:8]}"
    import_key = f"imp-{uuid4()}"
    supplier_key = f"sup-{uuid4()}"

    import_payload = {
        "external_ref": external_ref,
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
        "official_source_url": f"https://ted.europa.eu/en/notice/-/detail/{external_ref}",
        "clauses": [],
    }
    base_headers = {
        "X-Tenant-ID": str(tenant_id),
        "X-Actor-ID": str(actor_id),
    }

    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Missing Idempotency-Key on tender import -> 422
            missing_import = await client.post(
                "/api/v1/tenders/import",
                headers=base_headers,
                json=import_payload,
            )
            assert missing_import.status_code == 422

            # 2. First tender import creates record; replay returns stored response without duplicate
            first_import = await client.post(
                "/api/v1/tenders/import",
                headers={**base_headers, "Idempotency-Key": import_key},
                json=import_payload,
            )
            assert first_import.status_code == 200, first_import.text
            first_body = first_import.json()
            assert first_body["created"] is True
            created_tender_id = UUID(first_body["tender_id"])

            replay_import = await client.post(
                "/api/v1/tenders/import",
                headers={**base_headers, "Idempotency-Key": import_key},
                json=import_payload,
            )
            assert replay_import.status_code == 200, replay_import.text
            assert replay_import.json() == first_body

            async with AsyncSessionLocal() as session:
                await set_tenant_context(session, tenant_id)
                tender_count = (
                    await session.execute(
                        select(func.count(Tender.id)).where(
                            Tender.tenant_id == tenant_id,
                            Tender.external_ref == external_ref,
                        )
                    )
                ).scalar_one()
                assert tender_count == 1

            # 3. Missing Idempotency-Key on supplier creation -> 422
            supplier_payload = {
                "legal_name": f"TEST-HydroTech France {str(uuid4())[:6]}",
                "supplier_role": "FACTORY",
                "origin_country": "FR",
                "sanctions_screening_status": "NEEDS_REVIEW",
                "cert_codes": [],
            }
            missing_supplier = await client.post(
                f"/api/v1/tenders/{created_tender_id}/suppliers",
                headers=base_headers,
                json=supplier_payload,
            )
            assert missing_supplier.status_code == 422

            # 4. First supplier creation returns 201; replay returns stored response without duplicate
            first_supplier = await client.post(
                f"/api/v1/tenders/{created_tender_id}/suppliers",
                headers={**base_headers, "Idempotency-Key": supplier_key},
                json=supplier_payload,
            )
            assert first_supplier.status_code == 201, first_supplier.text
            first_sup_body = first_supplier.json()
            created_supplier_id = UUID(first_sup_body["supplier_id"])

            replay_supplier = await client.post(
                f"/api/v1/tenders/{created_tender_id}/suppliers",
                headers={**base_headers, "Idempotency-Key": supplier_key},
                json=supplier_payload,
            )
            assert replay_supplier.status_code == 201, replay_supplier.text
            assert replay_supplier.json() == first_sup_body

            async with AsyncSessionLocal() as session:
                await set_tenant_context(session, tenant_id)
                eval_count = (
                    await session.execute(
                        select(func.count(SupplierEvaluation.id)).where(
                            SupplierEvaluation.tenant_id == tenant_id,
                            SupplierEvaluation.supplier_id == created_supplier_id,
                        )
                    )
                ).scalar_one()
                assert eval_count == 1
    finally:
        await engine.dispose()
