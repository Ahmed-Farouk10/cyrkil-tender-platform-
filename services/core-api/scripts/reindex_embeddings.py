"""Embed the passages of uploaded tender documents that have no embedding, after the embedding model changed
(migration 0025 clears the vectors). Resumable: a rerun picks up what is still missing.

    uv run python scripts/reindex_embeddings.py            # every tender with missing embeddings
    uv run python scripts/reindex_embeddings.py --tender <tender-uuid>

The admin URL only lists the (tenant, tender) pairs, because the app role is subject to row-level security. Each
tender is then embedded through the app role, under its tenant's context, by the same service the API uses. Nothing is
audited: only derived vectors change. The run stops early when the daily AI budget is spent (BUDGET_PAUSED); rerun it
after the daily reset.
"""

import argparse
import asyncio
from uuid import UUID

from sqlalchemy import create_engine, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import settings
from app.db.urls import psycopg_url
from app.modules.document_qa.router import _service

PAIRS_SQL = text(
    "SELECT DISTINCT v.tenant_id, v.tender_id FROM document_chunks c "
    "JOIN tender_versions v ON v.id = c.tender_version_id WHERE c.embedding IS NULL"
)


def _pairs(tender: UUID | None) -> list[tuple[UUID, UUID]]:
    admin = create_engine(psycopg_url(settings.database_admin_url))
    try:
        with admin.connect() as conn:
            rows = [(row.tenant_id, row.tender_id) for row in conn.execute(PAIRS_SQL)]
    finally:
        admin.dispose()
    return [pair for pair in rows if tender is None or pair[1] == tender]


async def _run(tender: UUID | None) -> int:
    pairs = _pairs(tender)
    print(f"{len(pairs)} tender(s) with passages that have no embedding.")
    engine = create_async_engine(settings.database_app_url)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    embedded = remaining = 0
    paused: list[str] = []
    failed: list[str] = []
    try:
        for tenant_id, tender_id in pairs:
            while True:
                async with maker() as session:
                    result = await _service.reindex_tender(session, tenant_id, tender_id, None, None)
                embedded += result.processed
                if result.status == "BUDGET_PAUSED":
                    paused.append(str(tender_id))
                    break
                if result.status == "NOT_EMBEDDED":
                    failed.append(f"{tender_id}: {result.embedding_error}")
                    break
                if not result.remaining or result.processed == 0:
                    remaining += result.remaining or 0
                    break
                print(f"  {tender_id}: {result.processed} embedded, {result.remaining} left in this tender.")
    finally:
        await engine.dispose()
    print(f"Embedded {embedded} passage(s). Still missing: {remaining}.")
    if paused:
        print(f"Paused by the daily AI budget in {len(paused)} tender(s); rerun after the daily reset.")
    for line in failed:
        print(f"Embedding service did not answer: {line}")
    return 1 if failed else 0


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--tender", type=UUID, default=None, help="Only this tender id.")
    args = parser.parse_args()
    raise SystemExit(asyncio.run(_run(args.tender)))


if __name__ == "__main__":
    main()
