"""Large tender uploads through storage: the signed PUT, the size and checksum checks, and the fallback without R2.

No network: R2 is replaced by a fake that keeps objects in memory.
"""

import asyncio
import hashlib
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import httpx
import pytest
from fastapi import HTTPException

from app.core.document_store import LocalDocumentStore, R2DocumentStore
from app.modules.items.service import (
    MAX_STORAGE_UPLOAD_BYTES,
    UPLOAD_URL_TTL_SECONDS,
    ItemService,
    UploadUrlRequest,
)

TENANT = UUID("11111111-1111-1111-1111-111111111111")
TENDER = UUID("22222222-2222-2222-2222-222222222222")
ACTOR = UUID("33333333-3333-3333-3333-333333333333")
NOW = datetime(2026, 12, 5, 9, 0, 0, tzinfo=UTC)
BODY = b"Section 1. Scope of supply.\nSection 2. Delivery terms.\n"
SHA = hashlib.sha256(BODY).hexdigest()


def _r2(client: httpx.AsyncClient | None = None) -> R2DocumentStore:
    # The endpoint is never called: presigning is pure signing.
    return R2DocumentStore("https://acct.r2.cloudflarestorage.com", "cyrkil-docs", "AKID", "SECRET", client)


class FakeR2(R2DocumentStore):
    """An R2 store whose objects live in a dict; get() is the only call the upload path makes."""

    def __init__(self, objects: dict[str, bytes]) -> None:
        super().__init__("https://acct.r2.cloudflarestorage.com", "cyrkil-docs", "AKID", "SECRET")
        self.objects = objects

    async def get(self, key: str) -> bytes | None:
        return self.objects.get(key)


def _key(tenant: UUID = TENANT, tender: UUID = TENDER) -> str:
    return f"tenders/{tenant}/{tender}/{UUID('44444444-4444-4444-4444-444444444444')}"


def _presigned(content_length: int) -> dict[str, list[str]]:
    key = _key()
    url = _r2().presign_put(key, "text/plain; charset=utf-8", content_length, now=NOW)
    parts = urlsplit(url)
    assert parts.path == f"/cyrkil-docs/{key}"
    return parse_qs(parts.query)


def test_presigned_put_expires_in_ten_minutes_and_binds_length_and_type() -> None:
    query = _presigned(len(BODY))
    assert query["X-Amz-Expires"] == [str(UPLOAD_URL_TTL_SECONDS)] == ["600"]
    signed = query["X-Amz-SignedHeaders"][0].split(";")
    assert "content-length" in signed
    assert "content-type" in signed


def test_presigned_signature_changes_when_the_declared_length_changes() -> None:
    # The URL is only good for the exact size the browser declared: a different size must sign differently.
    assert _presigned(len(BODY))["X-Amz-Signature"] != _presigned(len(BODY) + 1)["X-Amz-Signature"]


def test_presigned_url_carries_no_secret_key() -> None:
    url = _r2().presign_put(_key(), "text/plain; charset=utf-8", 10, now=NOW)
    assert "SECRET" not in url
    assert "AKID" in url  # only the access key id, which the signature needs


def test_capability_offers_storage_only_when_r2_is_configured(tmp_path: Path) -> None:
    with_r2 = ItemService(files=FakeR2({})).upload_capability()
    assert with_r2.storage_max_bytes == MAX_STORAGE_UPLOAD_BYTES
    without = ItemService(files=LocalDocumentStore(tmp_path)).upload_capability()
    assert without.storage_max_bytes is None


def test_upload_url_without_r2_is_refused_so_the_client_falls_back(tmp_path: Path) -> None:
    service = ItemService(files=LocalDocumentStore(tmp_path))
    request = UploadUrlRequest(filename="scope.txt", size_bytes=10)
    with pytest.raises(HTTPException) as caught:
        asyncio.run(service.issue_upload_url(None, TENANT, ACTOR, TENDER, "k", request))  # type: ignore[arg-type]
    assert caught.value.status_code == 404
    assert caught.value.detail["code"] == "DIRECT_UPLOAD_ONLY"


def test_upload_url_refuses_files_over_fifty_megabytes_before_touching_the_database() -> None:
    service = ItemService(files=FakeR2({}))
    request = UploadUrlRequest(filename="big.pdf", size_bytes=MAX_STORAGE_UPLOAD_BYTES + 1)
    with pytest.raises(HTTPException) as caught:
        asyncio.run(service.issue_upload_url(None, TENANT, ACTOR, TENDER, "k", request))  # type: ignore[arg-type]
    assert caught.value.status_code == 413


def test_stored_upload_with_a_wrong_checksum_is_rejected_and_nothing_is_read_as_text() -> None:
    key = _key()
    service = ItemService(files=FakeR2({key: BODY}))
    with pytest.raises(HTTPException) as caught:
        asyncio.run(service.read_stored_upload(TENANT, TENDER, key, "scope.txt", "0" * 64))
    assert caught.value.status_code == 422
    assert caught.value.detail["code"] == "CHECKSUM_MISMATCH"


def test_stored_upload_under_another_tender_or_tenant_is_refused() -> None:
    other_tender = UUID("55555555-5555-5555-5555-555555555555")
    key = _key(tender=other_tender)
    service = ItemService(files=FakeR2({key: BODY}))
    with pytest.raises(HTTPException) as caught:
        asyncio.run(service.read_stored_upload(TENANT, TENDER, key, "scope.txt", SHA))
    assert caught.value.detail["code"] == "INVALID_UPLOAD_KEY"


def test_stored_upload_that_never_arrived_is_not_found() -> None:
    key = _key()
    service = ItemService(files=FakeR2({}))
    with pytest.raises(HTTPException) as caught:
        asyncio.run(service.read_stored_upload(TENANT, TENDER, key, "scope.txt", SHA))
    assert caught.value.status_code == 404
    assert caught.value.detail["code"] == "UPLOAD_NOT_FOUND"


def test_stored_upload_with_a_matching_checksum_is_read_like_a_direct_upload() -> None:
    key = _key()
    service = ItemService(files=FakeR2({key: BODY}))
    data, extraction = asyncio.run(service.read_stored_upload(TENANT, TENDER, key, "scope.txt", SHA))
    assert data == BODY
    assert extraction.source == "TEXT"
    assert "Delivery terms" in extraction.text
