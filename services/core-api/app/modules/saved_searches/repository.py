"""SQL for saved searches and their matched notices. Tenant context is set by the caller's transaction."""

from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import Text, column, func, select, update
from sqlalchemy.dialects.postgresql import JSONB, insert
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import OutboxEvent, RoutingRule, SavedSearch, SavedSearchHit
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
    ) -> list[MatchedNotice]:
        """Insert the notices not recorded yet; returns the new ones only, in request order."""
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
            .returning(SavedSearchHit.portal, SavedSearchHit.external_ref)
        )
        inserted = {(portal, ref) for portal, ref in (await session.execute(stmt)).all()}
        new: list[MatchedNotice] = []
        for notice in notices:
            key = (notice.portal, notice.external_ref)
            if key in inserted:
                inserted.discard(key)  # a notice repeated in one request counts once
                new.append(notice)
        return new

    async def mark_run(self, session: AsyncSession, saved_search_id: UUID, ran_at: datetime, match_count: int) -> None:
        await session.execute(
            update(SavedSearch)
            .where(SavedSearch.id == saved_search_id)
            .values(last_run_at=ran_at, last_match_count=match_count)
        )

    async def list_routing_rules(self, session: AsyncSession, tenant_id: UUID) -> list[RoutingRule]:
        stmt = select(RoutingRule).where(RoutingRule.tenant_id == tenant_id).order_by(RoutingRule.created_at)
        return list((await session.execute(stmt)).scalars())

    async def get_routing_rule(self, session: AsyncSession, tenant_id: UUID, rule_id: UUID) -> RoutingRule | None:
        stmt = select(RoutingRule).where(RoutingRule.tenant_id == tenant_id, RoutingRule.id == rule_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def active_rules_for_search(
        self, session: AsyncSession, tenant_id: UUID, saved_search_id: UUID
    ) -> list[RoutingRule]:
        stmt = select(RoutingRule).where(
            RoutingRule.tenant_id == tenant_id,
            RoutingRule.saved_search_id == saved_search_id,
            RoutingRule.active.is_(True),
        )
        return list((await session.execute(stmt)).scalars())

    async def latest_routed_results(
        self, session: AsyncSession, tenant_id: UUID
    ) -> dict[str, tuple[str, str | None, datetime]]:
        """The newest ROUTED_TENDER event per rule: (status, last_error, created_at), keyed by rule id."""
        rule_id = OutboxEvent.payload_json["rule_id"].astext
        stmt = (
            select(rule_id, OutboxEvent.status, OutboxEvent.last_error, OutboxEvent.created_at)
            .where(OutboxEvent.tenant_id == tenant_id, OutboxEvent.event_type == "ROUTED_TENDER")
            .distinct(rule_id)
            .order_by(rule_id, OutboxEvent.created_at.desc())
        )
        return {row[0]: (row[1], row[2], row[3]) for row in (await session.execute(stmt)).all()}

    async def add_routing_rule(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        saved_search_id: UUID,
        actor_id: UUID,
        channel: str,
        label: str,
        webhook_env_key: str,
    ) -> RoutingRule:
        rule = RoutingRule(
            id=uuid4(),
            tenant_id=tenant_id,
            saved_search_id=saved_search_id,
            channel=channel,
            label=label,
            webhook_env_key=webhook_env_key,
            active=True,
            created_by=actor_id,
            created_at=datetime.now(UTC),  # set here: a server default would be lazy-loaded after flush
        )
        session.add(rule)
        await session.flush()
        return rule

    async def delete_routing_rule(self, session: AsyncSession, rule: RoutingRule) -> None:
        await session.delete(rule)
