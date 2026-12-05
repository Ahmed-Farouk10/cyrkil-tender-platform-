"""A supplier's own certificate declaration is never COMPLIANT, and its expiry is never invented (SEC-07, SUP-01/02)."""

from uuid import uuid4

from httpx import AsyncClient
import pytest

from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401

_HEADERS = {"X-Tenant-ID": str(TENANT_CYRKIL_ID), "X-Actor-ID": str(USER_CLAIRE_ID)}
_URL = f"/api/v1/tenders/{TENDER_SEED_ID}/suppliers"


def _supplier(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "legal_name": f"TEST-Declared Pumps {uuid4().hex[:6]}",
        "supplier_role": "FACTORY",
        "origin_country": "DE",
        "sanctions_screening_status": "CLEAR",
        # Both codes are the seed tender's requirements, so every requirement is declared but none is verified.
        "cert_codes": ["ISO 9001:2015", "CE Machinery Directive 2006/42/EC"],
        "cert_expires_at": "2099-01-01",
    }
    body.update(overrides)
    return body


@pytest.mark.asyncio
async def test_declared_but_unverified_certificates_need_review_not_compliant(client: AsyncClient) -> None:
    # Fails on the unchanged code: the status is NON_COMPLIANT, because declared-but-unverified certs are a gap
    # and the response has no NEEDS_REVIEW state for them.
    response = await client.post(_URL, headers={**_HEADERS, "Idempotency-Key": f"decl-{uuid4()}"}, json=_supplier())
    assert response.status_code == 201, response.text
    assert response.json()["compliance_status"] == "NEEDS_REVIEW"
    assert response.json()["compliance_status"] != "COMPLIANT"


@pytest.mark.asyncio
async def test_declared_certificate_without_expiry_is_rejected_over_http(client: AsyncClient) -> None:
    # Fails on the unchanged code: the request is accepted (201) and a date 365 days ahead is stored.
    body = _supplier()
    body.pop("cert_expires_at")
    response = await client.post(_URL, headers={**_HEADERS, "Idempotency-Key": f"noexp-{uuid4()}"}, json=body)
    assert response.status_code == 422
