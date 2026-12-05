"""Where uploaded tender documents are kept: Cloudflare R2 when configured, otherwise the local disk.

Keys come from the tenant, tender, version and content hash, so the same bytes always land at the same key and a repeat
upload is harmless. Nothing here creates a bucket: a missing bucket is an error, not something this code provisions.
"""

import hashlib
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Protocol
from urllib.parse import quote
from uuid import UUID

import httpx

from app.config import Settings
from app.core.sigv4 import EMPTY_PAYLOAD_SHA256, presign_url, sign_request

_TIMEOUT_SECONDS = 20.0
PRESIGNED_PUT_SECONDS = 600


class DocumentStoreError(Exception):
    """The store did not accept or return the object. The caller maps it to a retryable error."""


class DocumentStore(Protocol):
    scheme: str

    async def put(self, key: str, data: bytes, content_type: str) -> None: ...

    async def get(self, key: str) -> bytes | None: ...


def document_key(tenant_id: UUID, tender_id: UUID, version_number: int, sha256: str, extension: str) -> str:
    return f"tenant/{tenant_id}/tender/{tender_id}/v{version_number}/{sha256}.{extension}"


def _checked(key: str) -> str:
    segments = key.split("/")
    if not key or key.startswith("/") or "\\" in key or any(part in ("", ".", "..") for part in segments):
        raise ValueError(f"unsafe document key: {key!r}")
    return key


class LocalDocumentStore:
    """Keeps files on disk under a hash of the key. The logical key is long enough to break Windows' 260-character
    path limit once the repository path is added, so the on-disk name is a short digest: root/ab/abcdef...
    """

    scheme = "local"

    def __init__(self, root: Path) -> None:
        self._root = root

    def _path(self, key: str) -> Path:
        digest = hashlib.sha256(_checked(key).encode("utf-8")).hexdigest()
        return self._root / digest[:2] / digest

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        path = self._path(key)
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        except OSError as exc:
            raise DocumentStoreError("the local document folder is not writable") from exc

    async def get(self, key: str) -> bytes | None:
        path = self._path(key)
        try:
            return path.read_bytes() if path.is_file() else None
        except OSError as exc:
            raise DocumentStoreError("the local document folder is not readable") from exc


class R2DocumentStore:
    """Cloudflare R2 through its S3-compatible API, signed with SigV4. The bucket must already exist."""

    scheme = "r2"

    def __init__(
        self,
        endpoint: str,
        bucket: str,
        access_key: str,
        secret_key: str,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._endpoint = endpoint.rstrip("/")
        self._bucket = bucket
        self._access_key = access_key
        self._secret_key = secret_key
        self._client = client or httpx.AsyncClient(timeout=_TIMEOUT_SECONDS)

    def _url(self, key: str) -> str:
        return f"{self._endpoint}/{self._bucket}/{quote(_checked(key), safe='/')}"

    def _headers(self, method: str, url: str, headers: dict[str, str], payload_sha256: str) -> dict[str, str]:
        return {
            **headers,
            **sign_request(
                method,
                url,
                headers=headers,
                payload_sha256=payload_sha256,
                access_key=self._access_key,
                secret_key=self._secret_key,
                region="auto",
                service="s3",
                now=datetime.now(UTC),
            ),
        }

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        url = self._url(key)
        headers = {"content-type": content_type}
        payload_sha256 = hashlib.sha256(data).hexdigest()
        try:
            response = await self._client.put(
                url, content=data, headers=self._headers("PUT", url, headers, payload_sha256)
            )
        except httpx.HTTPError as exc:
            raise DocumentStoreError("R2 did not answer the upload") from exc
        if response.status_code >= 300:
            raise DocumentStoreError(f"R2 refused the upload with status {response.status_code}")

    def presign_put(self, key: str, content_type: str, content_length: int, now: datetime | None = None) -> str:
        """A URL a browser can PUT the object to, for PRESIGNED_PUT_SECONDS. The content type and exact length are
        signed, so R2 refuses any other body."""
        return presign_url(
            "PUT",
            self._url(key),
            headers={"content-type": content_type, "content-length": str(content_length)},
            access_key=self._access_key,
            secret_key=self._secret_key,
            region="auto",
            service="s3",
            now=now or datetime.now(UTC),
            expires_seconds=PRESIGNED_PUT_SECONDS,
        )

    async def get(self, key: str) -> bytes | None:
        url = self._url(key)
        try:
            response = await self._client.get(url, headers=self._headers("GET", url, {}, EMPTY_PAYLOAD_SHA256))
        except httpx.HTTPError as exc:
            raise DocumentStoreError("R2 did not answer the download") from exc
        if response.status_code == 404:
            return None
        if response.status_code >= 300:
            raise DocumentStoreError(f"R2 refused the download with status {response.status_code}")
        return response.content


def document_store_from_settings(config: Settings) -> DocumentStore:
    """R2 only when every R2 setting is present; otherwise the local disk, so a laptop without keys still works."""
    r2_settings = (
        config.cloudflare_r2_endpoint,
        config.cloudflare_r2_bucket,
        config.cloudflare_r2_access_key_id,
        config.cloudflare_r2_secret_access_key,
    )
    if all(r2_settings):
        return R2DocumentStore(
            config.cloudflare_r2_endpoint,
            config.cloudflare_r2_bucket,
            config.cloudflare_r2_access_key_id,
            config.cloudflare_r2_secret_access_key,
        )
    root = Path(config.document_store_dir)
    if os.environ.get("VERCEL") and not root.is_absolute():
        # shortcut: Vercel's filesystem is read-only except /tmp, which is per instance and short-lived, so a file
        # may later read as FILE_MISSING; set the CLOUDFLARE_R2_* variables in Vercel to keep files.
        root = Path("/tmp/cyrkil-documents")
    return LocalDocumentStore(root)
