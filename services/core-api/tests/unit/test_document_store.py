"""Document storage: keys, the local disk store, the R2 request shape, and which store settings select."""

import asyncio
import hashlib
from pathlib import Path
from uuid import UUID

import httpx
import pytest

from app.config import Settings
from app.core.document_store import (
    DocumentStoreError,
    LocalDocumentStore,
    R2DocumentStore,
    document_key,
    document_store_from_settings,
)

TENANT = UUID("11111111-1111-1111-1111-111111111111")
TENDER = UUID("22222222-2222-2222-2222-222222222222")
DATA = b"%PDF-1.4 test bytes"
SHA = hashlib.sha256(DATA).hexdigest()


def test_key_is_tenant_tender_version_and_content_hash() -> None:
    key = document_key(TENANT, TENDER, 3, SHA, "pdf")
    assert key == f"tenant/{TENANT}/tender/{TENDER}/v3/{SHA}.pdf"


def test_local_store_round_trips_bytes(tmp_path: Path) -> None:
    store = LocalDocumentStore(tmp_path)
    key = document_key(TENANT, TENDER, 1, SHA, "pdf")

    async def run() -> tuple[bytes | None, bytes | None]:
        await store.put(key, DATA, "application/pdf")
        return await store.get(key), await store.get("tenant/x/missing.pdf")

    stored, missing = asyncio.run(run())
    assert stored == DATA
    assert missing is None


def test_local_files_keep_short_paths_for_windows(tmp_path: Path) -> None:
    # The logical key alone is ~130 characters; on disk it must stay well inside Windows' 260-character MAX_PATH.
    asyncio.run(LocalDocumentStore(tmp_path).put(document_key(TENANT, TENDER, 1, SHA, "pdf"), DATA, "application/pdf"))
    (stored,) = [path for path in tmp_path.rglob("*") if path.is_file()]
    assert len(str(stored.relative_to(tmp_path))) < 80


@pytest.mark.parametrize("key", ["../escape.pdf", "/abs.pdf", "a/../b.pdf", "a//b.pdf", "a\\b.pdf", ""])
def test_unsafe_keys_are_refused_before_touching_disk(tmp_path: Path, key: str) -> None:
    with pytest.raises(ValueError):
        asyncio.run(LocalDocumentStore(tmp_path).put(key, DATA, "application/pdf"))
    assert not any(tmp_path.iterdir())


def _r2(handler) -> R2DocumentStore:  # type: ignore[no-untyped-def]
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return R2DocumentStore("https://acct.r2.cloudflarestorage.com/", "cyrkil-docs", "AKID", "SECRET", client)


def test_r2_put_is_signed_and_addresses_the_bucket_and_key() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200)

    key = document_key(TENANT, TENDER, 1, SHA, "pdf")
    asyncio.run(_r2(handler).put(key, DATA, "application/pdf"))
    request = seen[0]
    assert request.method == "PUT"
    assert str(request.url) == f"https://acct.r2.cloudflarestorage.com/cyrkil-docs/{key}"
    assert request.headers["x-amz-content-sha256"] == SHA
    assert request.headers["authorization"].startswith("AWS4-HMAC-SHA256 Credential=AKID/")
    assert request.content == DATA


def test_r2_get_of_a_missing_object_is_none_not_an_error() -> None:
    assert asyncio.run(_r2(lambda _r: httpx.Response(404)).get("tenant/x/a.pdf")) is None


def test_r2_refusal_is_a_store_error_so_the_caller_can_retry() -> None:
    with pytest.raises(DocumentStoreError):
        asyncio.run(_r2(lambda _r: httpx.Response(503)).put("tenant/x/a.pdf", DATA, "application/pdf"))


def test_r2_network_failure_is_a_store_error() -> None:
    def unreachable(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no route", request=request)

    with pytest.raises(DocumentStoreError):
        asyncio.run(_r2(unreachable).get("tenant/x/a.pdf"))


def test_r2_is_chosen_only_when_all_four_settings_are_present(tmp_path: Path) -> None:
    base = {
        "cloudflare_r2_endpoint": "",
        "cloudflare_r2_bucket": "",
        "cloudflare_r2_access_key_id": "",
        "cloudflare_r2_secret_access_key": "",
        "document_store_dir": str(tmp_path),
    }
    assert isinstance(document_store_from_settings(Settings(**base)), LocalDocumentStore)
    partial = Settings(**{**base, "cloudflare_r2_endpoint": "https://x.example", "cloudflare_r2_bucket": "b"})
    assert isinstance(document_store_from_settings(partial), LocalDocumentStore)
    full = Settings(
        **{
            **base,
            "cloudflare_r2_endpoint": "https://x.example",
            "cloudflare_r2_bucket": "b",
            "cloudflare_r2_access_key_id": "k",
            "cloudflare_r2_secret_access_key": "s",
        }
    )
    assert isinstance(document_store_from_settings(full), R2DocumentStore)


def test_unwritable_local_folder_is_a_store_error_not_a_crash(tmp_path: Path) -> None:
    blocker = tmp_path / "file-not-dir"
    blocker.write_text("x")
    store = LocalDocumentStore(blocker)  # a file where the folder should be: mkdir fails
    with pytest.raises(DocumentStoreError):
        asyncio.run(store.put("tenant/a/tender/b/v1/c.pdf", b"%PDF", "application/pdf"))


def test_vercel_without_r2_keeps_files_under_tmp(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VERCEL", "1")
    store = document_store_from_settings(Settings(document_store_dir="var/documents", cloudflare_r2_bucket=""))
    assert isinstance(store, LocalDocumentStore)
    assert store._root == Path("/tmp/cyrkil-documents")
