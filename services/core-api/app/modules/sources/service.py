"""Last fetch outcome per official source: recorded by the web server, read by the coverage view."""

from datetime import UTC, datetime

from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.sources.repository import SourceStatusRepository


class SourceOutcome(BaseModel):
    source_id: str = Field(..., pattern=r"^[A-Z0-9_]{2,40}$")
    ok: bool
    at: datetime | None = None
    item_count: int | None = Field(default=None, ge=0)
    # Status text only (e.g. "HTTP 503"); callers never send URLs or keys.
    error: str | None = Field(default=None, max_length=200)


class SourceStatusItem(BaseModel):
    source_id: str
    last_success_at: datetime | None
    last_error_at: datetime | None
    last_error: str | None
    last_item_count: int | None


class SourceStatusService:
    def __init__(self) -> None:
        self._repository = SourceStatusRepository()

    async def record(self, session: AsyncSession, outcomes: list[SourceOutcome]) -> int:
        now = datetime.now(UTC)
        for o in outcomes:
            # Never let a caller stamp a fetch in the future.
            at = min(o.at, now) if o.at else now
            await self._repository.record(session, o.source_id, o.ok, at, o.item_count, None if o.ok else o.error)
        await session.commit()
        return len(outcomes)

    async def list_all(self, session: AsyncSession) -> list[SourceStatusItem]:
        return [SourceStatusItem(**row) for row in await self._repository.list_all(session)]
