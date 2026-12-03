"""Reads and upserts of the global source_status table (no tenant data, no RLS)."""

from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


class SourceStatusRepository:
    async def record(
        self, session: AsyncSession, source_id: str, ok: bool, at: datetime, item_count: int | None, error: str | None
    ) -> None:
        # A success keeps the last error on record; an error keeps the last success.
        await session.execute(
            text(
                """
                INSERT INTO source_status (source_id, last_success_at, last_error_at, last_error, last_item_count)
                VALUES (:id, CASE WHEN CAST(:ok AS boolean) THEN CAST(:at AS timestamptz) END, CASE WHEN CAST(:ok AS boolean) THEN NULL ELSE CAST(:at AS timestamptz) END,
                        CASE WHEN CAST(:ok AS boolean) THEN NULL ELSE CAST(:error AS text) END, CASE WHEN CAST(:ok AS boolean) THEN CAST(:count AS integer) END)
                ON CONFLICT (source_id) DO UPDATE SET
                  last_success_at = CASE WHEN CAST(:ok AS boolean) THEN GREATEST(source_status.last_success_at, CAST(:at AS timestamptz))
                                         ELSE source_status.last_success_at END,
                  last_item_count = CASE WHEN CAST(:ok AS boolean) THEN CAST(:count AS integer) ELSE source_status.last_item_count END,
                  last_error_at = CASE WHEN CAST(:ok AS boolean) THEN source_status.last_error_at
                                       ELSE GREATEST(source_status.last_error_at, CAST(:at AS timestamptz)) END,
                  last_error = CASE WHEN CAST(:ok AS boolean) THEN source_status.last_error ELSE CAST(:error AS text) END
                """
            ),
            {"id": source_id, "ok": ok, "at": at, "count": item_count, "error": error},
        )

    async def list_all(self, session: AsyncSession) -> list[dict[str, Any]]:
        rows = await session.execute(
            text(
                "SELECT source_id, last_success_at, last_error_at, last_error, last_item_count "
                "FROM source_status ORDER BY source_id"
            )
        )
        return [dict(r._mapping) for r in rows]
