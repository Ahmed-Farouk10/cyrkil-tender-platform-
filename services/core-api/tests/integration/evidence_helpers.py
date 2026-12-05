"""Helpers for tests that touch document evidence and cleared missing items (FUN-05, GOV-05, SEC-08)."""

import importlib
from pathlib import Path
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

from app.config import settings
from app.core.document_store import LocalDocumentStore
from app.db.urls import psycopg_url
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID
from tests.pdf_builder import pdf_with_text


def install_local_store(monkeypatch, tmp_path: Path) -> LocalDocumentStore:
    """Send uploads and evidence checks to a temporary disk store."""
    store = LocalDocumentStore(tmp_path)
    items_service = importlib.import_module("app.modules.items.router")._service
    governance_service = importlib.import_module("app.modules.governance.router")._service
    monkeypatch.setattr(items_service, "_files", store)
    monkeypatch.setattr(governance_service, "_files", store, raising=False)
    return store


def upload_evidence(client: TestClient) -> str:
    """Upload a PDF to the seed tender's current version and return its document id."""
    response = client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents",
        params={"filename": "evidence.pdf"},
        content=pdf_with_text([f"Evidence {uuid4().hex[:8]}."]),
        headers={"X-Tenant-ID": str(TENANT_CYRKIL_ID), "X-Actor-ID": str(USER_CLAIRE_ID), "Idempotency-Key": f"up-{uuid4()}"},
    )
    assert response.status_code == 200, response.text
    return response.json()["document_id"]


def clear_missing_items_for_export() -> None:
    """Test setup only (admin): drop the seeded missing-document gaps so an export is judged on its own gates."""
    engine = create_engine(psycopg_url(settings.database_admin_url))
    try:
        with engine.begin() as conn:
            conn.execute(text("UPDATE bid_sections SET missing_items_json = '[]' WHERE tender_id = :tid"), {"tid": str(TENDER_SEED_ID)})
    finally:
        engine.dispose()
