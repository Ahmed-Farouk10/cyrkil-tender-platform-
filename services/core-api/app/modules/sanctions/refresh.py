"""Download official feeds and replace each current snapshot in an owner transaction."""

import asyncio
from csv import Error as CsvError
from collections.abc import Callable
from datetime import UTC, datetime
from hashlib import sha256
import logging
from xml.etree.ElementTree import ParseError

import httpx
from fastapi import HTTPException
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.db.urls import asyncpg_url
from app.modules.sanctions.feeds import EU_XML, OFAC_EXPORTS, UN_XML, parse_eu, parse_ofac, parse_un
from app.modules.sanctions.repository import SanctionsRepository
from app.modules.sanctions.rules import Entry
from app.modules.sanctions.schemas import ListName, SourceError

logger = logging.getLogger(__name__)
MAX_BYTES = 64 * 1024 * 1024
FEEDS: dict[ListName, tuple[tuple[str, ...], Callable[..., list[Entry]]]] = {
    "OFAC_SDN": (tuple(f"{OFAC_EXPORTS}/{file}.CSV" for file in ("SDN", "ALT", "ADD")), parse_ofac),
    "UN": ((UN_XML,), parse_un),
    "EU": ((EU_XML,), parse_eu),
}


# OFAC and the UN answer with a short-lived redirect to their storage; follow only to these hosts.
DOWNLOAD_HOSTS = (
    "sanctionslistservice.ofac.treas.gov",
    "scsanctions.un.org",
    "webgate.ec.europa.eu",
    ".s3.us-gov-west-1.amazonaws.com",
    ".blob.core.windows.net",
)


def allowed_download_host(host: str) -> bool:
    return any(host == h or (h.startswith(".") and host.endswith(h)) for h in DOWNLOAD_HOSTS)


async def _only_allowed_hosts(request: httpx.Request) -> None:
    # Runs before every request, redirects included, so no other host is ever contacted.
    if request.url.scheme != "https" or not allowed_download_host(request.url.host):
        raise ValueError("Sanctions download redirected to an unexpected host")


async def _download(client: httpx.AsyncClient, url: str) -> bytes:
    async with client.stream("GET", url) as response:
        response.raise_for_status()
        data = bytearray()
        async for chunk in response.aiter_bytes():
            data.extend(chunk)
            if len(data) > MAX_BYTES:
                raise ValueError("Sanctions download too large")
    return bytes(data)


async def _refresh_feed(
    source: ListName, client: httpx.AsyncClient, sessions: async_sessionmaker[AsyncSession], key: str
) -> None:
    repo = SanctionsRepository()
    urls, parse = FEEDS[source]
    error: SourceError | None = None
    digest = None
    entries: list[Entry] = []
    fetched_at = datetime.now(UTC)
    try:
        async with asyncio.timeout(75):
            parts = await asyncio.gather(*(_download(client, url) for url in urls))
    except httpx.HTTPStatusError as exc:
        error = "DOWNLOAD_DENIED" if exc.response.status_code in {401, 403} else "DOWNLOAD_FAILED"
    except (httpx.HTTPError, TimeoutError):
        error = "DOWNLOAD_FAILED"
    except ValueError:
        error = "INVALID_FILE"
    else:
        # Each digest covers the exact downloaded bytes. For OFAC, hash the three file digests in order.
        digest = sha256(b"".join(sha256(part).digest() for part in parts)).hexdigest() if len(parts) > 1 else sha256(parts[0]).hexdigest()
        try:
            entries = await asyncio.to_thread(parse, *parts)
            if not entries or any(not row.entry_id or not row.name for row in entries):
                raise ValueError("Missing sanctions entries")
            if len({row.entry_id for row in entries}) != len(entries):
                raise ValueError("Duplicate sanctions entry identifier")
        except (ValueError, ParseError, CsvError):
            error = "INVALID_FILE"

    try:
        async with sessions.begin() as session:
            await repo.save_run(session, source, key, fetched_at, entries if error is None else [], digest, error)
    except SQLAlchemyError:
        # The replacement transaction rolled back, including its delete.
        logger.warning("sanctions_swap_failed", extra={"source": source})
        async with sessions.begin() as session:
            await repo.save_run(session, source, key, fetched_at, [], digest, "STORE_FAILED")


async def refresh_lists(key: str) -> None:
    # cyrkil_app writes only the global sanctions tables (granted in 0031); no owner credential is needed in production.
    engine = create_async_engine(asyncpg_url(settings.database_app_url), poolclass=NullPool, hide_parameters=True)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(25, connect=5), follow_redirects=True, max_redirects=3, event_hooks={"request": [_only_allowed_hosts]}) as client:
            results = await asyncio.gather(
                *(_refresh_feed(source, client, sessions, key) for source in FEEDS), return_exceptions=True
            )
        if any(isinstance(result, Exception) for result in results):
            logger.error("sanctions_refresh_store_unavailable")
            raise HTTPException(503, detail={"code": "SANCTIONS_REFRESH_STORE_UNAVAILABLE"})
    finally:
        await engine.dispose()
