"""Uploaded PDFs keep their original file and serve it back to the same tenant only, against live postgres."""

import re
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient

from app.core.document_store import LocalDocumentStore
from app.db.models import TenderDocument
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal
from app.modules.items import router as items_router
from app.seed.trial_seed import TENANT_CYRKIL_ID, TENDER_SEED_ID, USER_CLAIRE_ID
from tests.integration.test_tender_monitoring import baseline, client  # noqa: F401
from tests.ocr_builder import scanned_png
from tests.pdf_builder import blank_pdf, pdf_with_text


@pytest.fixture
def local_files(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> LocalDocumentStore:
    store = LocalDocumentStore(tmp_path)
    monkeypatch.setattr(items_router._service, "_files", store)
    return store


def _files_on_disk(store: LocalDocumentStore) -> list[Path]:
    return [path for path in store._root.rglob("*") if path.is_file()]


def _headers(tenant: UUID = TENANT_CYRKIL_ID) -> dict[str, str]:
    return {"X-Tenant-ID": str(tenant), "X-Actor-ID": str(USER_CLAIRE_ID), "Idempotency-Key": f"pdf-{uuid4()}"}


async def _upload_pdf(client: AsyncClient, data: bytes, name: str = "spec.pdf") -> dict[str, Any]:
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents", params={"filename": name}, content=data, headers=_headers()
    )
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.asyncio
async def test_uploaded_pdf_is_served_back_byte_for_byte(client: AsyncClient, local_files: LocalDocumentStore) -> None:
    data = pdf_with_text([f"Item {uuid4().hex[:8]}: submersible pump, 12 units."])
    uploaded = await _upload_pdf(client, data)
    assert uploaded["pages"]["1"].startswith("Item ")

    download = await client.get(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents/{uploaded['document_id']}/file",
        headers={"X-Tenant-ID": str(TENANT_CYRKIL_ID)},
    )
    assert download.status_code == 200, download.text
    assert download.content == data
    assert download.headers["content-type"] == "application/pdf"
    assert "spec.pdf" in download.headers["content-disposition"]
    assert download.headers["x-content-type-options"] == "nosniff"
    assert download.headers["cache-control"] == "private, no-store"


@pytest.mark.asyncio
async def test_the_row_records_its_key_type_and_size(client: AsyncClient, local_files: LocalDocumentStore) -> None:
    data = pdf_with_text([f"Clause {uuid4().hex[:8]} applies."])
    uploaded = await _upload_pdf(client, data)
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        row = await session.get(TenderDocument, UUID(uploaded["document_id"]))
    assert row is not None
    pattern = rf"tenant/{TENANT_CYRKIL_ID}/tender/{TENDER_SEED_ID}/v\d+/{uploaded['sha256']}\.pdf"
    assert re.fullmatch(pattern, row.storage_key), row.storage_key
    assert row.content_type == "application/pdf"
    assert row.size_bytes == len(data)
    assert await local_files.get(row.storage_key) == data


@pytest.mark.asyncio
async def test_a_scanned_png_is_read_by_ocr_and_marked_as_ocr(client: AsyncClient, local_files: LocalDocumentStore) -> None:
    data = scanned_png("Item 1: Submersible sewage pump, 12 units.")
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents",
        params={"filename": "scan.png"},
        content=data,
        headers=_headers(),
    )
    assert response.status_code == 200, response.text
    uploaded = response.json()
    assert uploaded["text_source"] == "OCR"
    assert "pump" in uploaded["pages"]["1"].lower()
    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, TENANT_CYRKIL_ID)
        row = await session.get(TenderDocument, UUID(uploaded["document_id"]))
        assert row is not None and row.text_source == "OCR"
    assert len(_files_on_disk(local_files)) == 1


@pytest.mark.asyncio
async def test_a_blank_scanned_pdf_has_nothing_to_read_and_is_not_stored(client: AsyncClient, local_files: LocalDocumentStore) -> None:
    response = await client.post(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents",
        params={"filename": "scan.pdf"},
        content=blank_pdf(1),
        headers=_headers(),
    )
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "EMPTY_DOCUMENT"
    assert _files_on_disk(local_files) == [], "a refused file must not be stored"


@pytest.mark.asyncio
async def test_another_tenant_cannot_download_the_file(client: AsyncClient, local_files: LocalDocumentStore) -> None:
    uploaded = await _upload_pdf(client, pdf_with_text([f"Private {uuid4().hex[:8]} note."]))
    response = await client.get(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents/{uploaded['document_id']}/file",
        headers={"X-Tenant-ID": str(uuid4())},
    )
    assert response.status_code == 403


@pytest.mark.asyncio
async def test_a_missing_stored_file_is_reported_not_invented(client: AsyncClient, local_files: LocalDocumentStore) -> None:
    uploaded = await _upload_pdf(client, pdf_with_text([f"Gone {uuid4().hex[:8]} line."]))
    for path in _files_on_disk(local_files):
        path.unlink()
    response = await client.get(
        f"/api/v1/tenders/{TENDER_SEED_ID}/documents/{uploaded['document_id']}/file",
        headers={"X-Tenant-ID": str(TENANT_CYRKIL_ID)},
    )
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "FILE_MISSING"
