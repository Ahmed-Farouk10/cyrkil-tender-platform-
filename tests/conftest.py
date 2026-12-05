"""Shared fixtures for the Phase B root suite (integration + contract) against the live stack.

Run from repo root with the core-api environment (it provides httpx, psycopg and app.seed):
    uv run --project services/core-api --extra dev pytest tests/integration tests/contract
"""

import hashlib
import os
from collections.abc import Iterator

import pytest

from app.seed.reset_trial import reset_trial_to_v1
from app.seed.trial_seed import TENANT_CYRKIL_ID

CORE_API_URL = os.environ.get("CORE_API_URL", "http://127.0.0.1:8000")
AI_WORKER_URL = os.environ.get("AI_WORKER_URL", "http://127.0.0.1:8001")
WEB_URL = os.environ.get("WEB_URL", "http://127.0.0.1:3000")
# Admin Basic auth for the BFF; None when the web server runs with auth off.
WEB_AUTH = (
    (os.environ["BASIC_AUTH_USER"], os.environ.get("BASIC_AUTH_PASSWORD", ""))
    if os.environ.get("BASIC_AUTH_USER")
    else None
)
PG_ADMIN_DSN = os.environ.get(
    "PG_ADMIN_DSN", "postgresql://postgres:postgres_dev_password@127.0.0.1:5432/cyrkil_tenders"
)
PG_APP_DSN = os.environ.get(
    "PG_APP_DSN", "postgresql://cyrkil_app:cyrkil_app_dev_password@127.0.0.1:5432/cyrkil_tenders"
)
PG_READONLY_DSN = os.environ.get(
    "PG_READONLY_DSN", "postgresql://cyrkil_readonly:cyrkil_ro_dev_password@127.0.0.1:5432/cyrkil_tenders"
)


def core_headers(actor_id: object, idempotency_key: str | None = None, tenant_id: object = None) -> dict[str, str]:
    """Headers the BFF would inject; tests call core-api server-to-server like the BFF does."""
    headers = {"X-Tenant-ID": str(tenant_id or TENANT_CYRKIL_ID), "X-Actor-ID": str(actor_id)}
    if os.environ.get("CYRKIL_BFF_SECRET"):
        headers["X-CYRKIL-BFF-SECRET"] = os.environ["CYRKIL_BFF_SECRET"]
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key
    return headers


# Official Addendum v2 (TED-2026-418920-COR1), identical to the session-3 integration payload.
ADDENDUM_V2_PAYLOAD = {
    "version_number": 2,
    "addendum_ref": "TED-2026-418920-COR1",
    "eforms_tags": ["BG-9", "BT-718", "BT-13716", "BT-141"],
    "required_certs": ["ISO 9001:2015", "CE Machinery Directive 2006/42/EC", "IEC 60034-30-1 IE4"],
    "closing_at_utc": "2027-01-01T11:00:00Z",
    "buyer_timezone": "Europe/Paris",
    "closing_time_published": True,
    "timezone_published": True,
    "enquiry_deadline_utc": "2026-12-22T16:00:00Z",
    "bid_validity_days": 120,
    "official_source_url": "https://ted.europa.eu/en/notice/-/detail/418920-2026-COR1",
    "changes_summary": [
        "Added mandatory IEC 60034-30-1 IE4 Super-Premium Efficiency Motor Certificate.",
        "Extended closing deadline by +14 days.",
    ],
    "clause_updates": [
        {
            "clause_ref": "2.4",
            "page_number": 1,
            "category": "CERTIFICATION",
            "requirement_text": "Factories must hold valid ISO 9001:2015, CE Machinery Directive 2006/42/EC, and IEC 60034-30-1 IE4 certificates.",
            "verbatim_quote": "Clause 2.4 is amended to require IEC 60034-30-1 IE4 Super-Premium Efficiency Motor Certification.",
        }
    ],
    "document_filename": "TED-2026-418920_v2_Corrigendum_COR1.pdf",
    "document_sha256": hashlib.sha256(b"TED-2026-418920_v2_Corrigendum_COR1.pdf").hexdigest(),
}


@pytest.fixture(scope="module", autouse=True)
def trial_v1_baseline() -> Iterator[None]:
    """Every module starts and ends on the clean v1 TED-2026-418920 baseline."""
    reset_trial_to_v1()
    yield
    reset_trial_to_v1()
