"""SQL for saved searches and their matched notices. Tenant context is set by the caller's transaction."""

from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import Text, column, func, select, update
from sqlalchemy.dialects.postgresql import JSONB, insert
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import SavedSearch, SavedSearchHit
from app.modules.saved_searches.schemas import MatchedNotice


class SavedSearchRepository:
    async def list_saved_searches(self, session: AsyncSession, tenant_id: UUID) -> list[SavedSearch]:
        stmt = select(SavedSearch).where(SavedSearch.tenant_id == tenant_id).order_by(SavedSearch.created_at)
        return list((await session.execute(stmt)).scalars())

    async def get_saved_search(
        self, session: AsyncSession, tenant_id: UUID, saved_search_id: UUID
    ) -> SavedSearch | None:
        stmt = select(SavedSearch).where(SavedSearch.tenant_id == tenant_id, SavedSearch.id == saved_search_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def add_saved_search(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, name: str, query: dict[str, Any]
    ) -> SavedSearch:
        saved_search = SavedSearch(
            id=uuid4(),
            tenant_id=tenant_id,
            name=name,
            query_json=query,
            created_by=actor_id,
            created_at=datetime.now(UTC),  # set here: a server default would be lazy-loaded after flush
        )
        session.add(saved_search)
        await session.flush()
        return saved_search

    async def delete_saved_search(self, session: AsyncSession, saved_search: SavedSearch) -> None:
        await session.delete(saved_search)

    async def list_due(self, session: AsyncSession, limit: int) -> list[Mapping[str, Any]]:
        """Saved searches of every tenant, least recently run first; reads through SECURITY DEFINER (migration 0015)."""
        due = func.saved_searches_due(limit).table_valued(
            column("id", PG_UUID(as_uuid=True)),
            column("tenant_id", PG_UUID(as_uuid=True)),
            column("name", Text()),
            column("query_json", JSONB()),
        ).render_derived()
        rows = await session.execute(select(due.c.id, due.c.tenant_id, due.c.name, due.c.query_json))
        return list(rows.mappings())

    async def insert_new_hits(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        saved_search_id: UUID,
        notices: list[MatchedNotice],
        seen_at: datetime,
    ) -> list[tuple[str, str, str]]:
        """Insert the notices not recorded yet; returns (portal, external_ref, title) of the new ones only."""
        if not notices:
            return []
        values = [
            {
                "id": uuid4(),
                "tenant_id": tenant_id,
                "saved_search_id": saved_search_id,
                "portal": notice.portal,
                "external_ref": notice.external_ref,
                "title": notice.title,
                "first_seen_at": seen_at,
            }
            for notice in notices
        ]
        stmt = (
            insert(SavedSearchHit)
            .values(values)
            .on_conflict_do_nothing(constraint="uq_saved_search_hit")
            .returning(SavedSearchHit.portal, SavedSearchHit.external_ref, SavedSearchHit.title)
        )
        return [(portal, ref, title) for portal, ref, title in (await session.execute(stmt)).all()]

    async def mark_run(self, session: AsyncSession, saved_search_id: UUID, ran_at: datetime, match_count: int) -> None:
        await session.execute(
            update(SavedSearch)
            .where(SavedSearch.id == saved_search_id)
            .values(last_run_at=ran_at, last_match_count=match_count)
        )
