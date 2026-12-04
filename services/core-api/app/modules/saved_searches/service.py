"""Saved searches: the tenant's CRUD (audited, idempotent), routing rules, and the matcher's recording of open notices."""

from datetime import UTC, datetime
import os
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import OutboxEvent, RoutingRule, SavedSearch
from app.db.rls import set_tenant_context
from app.modules.alerts.rules import resolve_webhook
from app.modules.audit.service import AuditService
from app.modules.governance.repository import GovernanceRepository
from app.modules.saved_searches.repository import SavedSearchRepository
from app.modules.saved_searches.rules import is_open_notice, routed_payload
from app.modules.saved_searches.schemas import (
    CreateRoutingRuleRequest,
    CreateSavedSearchRequest,
    DeleteRoutingRuleResponse,
    DeleteSavedSearchResponse,
    DueSavedSearch,
    DueSavedSearchesResponse,
    RecordMatchesRequest,
    RecordMatchesResponse,
    RoutingRuleItem,
    RoutingRuleListResponse,
    SavedSearchItem,
    SavedSearchListResponse,
    SavedSearchQuery,
    UpdateRoutingRuleRequest,
)
from app.modules.tenders.refresh_service import REFRESH_ACTOR_ID

# Matches named in the outbox payload; the full list stays in saved_search_hits.
_MATCH_PREVIEW = 10


def _to_item(row: SavedSearch) -> SavedSearchItem:
    return SavedSearchItem(
        id=row.id,
        name=row.name,
        query=SavedSearchQuery.model_validate(row.query_json),
        created_at=row.created_at,
        last_run_at=row.last_run_at,
        last_match_count=row.last_match_count,
    )


def _rule_item(row: RoutingRule, last: tuple[str, str | None, datetime] | None) -> RoutingRuleItem:
    """The rule as the owner sees it: connection from the environment, last routed result from the outbox."""
    url, code = resolve_webhook(row.webhook_env_key, os.environ)
    return RoutingRuleItem(
        id=row.id,
        saved_search_id=row.saved_search_id,
        channel=row.channel,
        label=row.label,
        webhook_env_key=row.webhook_env_key,
        active=row.active,
        created_at=row.created_at,
        connection="CONNECTED" if url else code,
        last_status=last[0] if last else None,
        last_error=last[1] if last else None,
        last_routed_at=last[2] if last else None,
    )


class SavedSearchService:
    def __init__(
        self,
        repository: SavedSearchRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
    ) -> None:
        self._repository = repository or SavedSearchRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()

    async def list_saved_searches(self, session: AsyncSession, tenant_id: UUID) -> SavedSearchListResponse:
        await set_tenant_context(session, tenant_id)
        items = [_to_item(row) for row in await self._repository.list_saved_searches(session, tenant_id)]
        return SavedSearchListResponse(total=len(items), items=items)

    async def create_saved_search(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        payload: CreateSavedSearchRequest,
    ) -> SavedSearchItem:
        endpoint = "POST:/api/v1/saved-searches"
        request_hash = self._idempotency.compute_request_hash(payload.model_dump(mode="json"))
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return SavedSearchItem.model_validate(cached)

        row = await self._repository.add_saved_search(
            session, tenant_id, actor_id, payload.name, payload.query.model_dump(mode="json")
        )
        result = _to_item(row)
        await self._record_change(session, tenant_id, actor_id, row.id, "SAVED_SEARCH_CREATED", {"name": row.name})
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def delete_saved_search(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        saved_search_id: UUID,
        idempotency_key: str,
    ) -> DeleteSavedSearchResponse:
        endpoint = f"DELETE:/api/v1/saved-searches/{saved_search_id}"
        request_hash = self._idempotency.compute_request_hash({"saved_search_id": str(saved_search_id)})
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return DeleteSavedSearchResponse.model_validate(cached)

        row = await self._repository.get_saved_search(session, tenant_id, saved_search_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Saved search not found.")
        name = row.name
        await self._repository.delete_saved_search(session, row)
        result = DeleteSavedSearchResponse(id=saved_search_id)
        await self._record_change(session, tenant_id, actor_id, saved_search_id, "SAVED_SEARCH_DELETED", {"name": name})
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def list_due(self, session: AsyncSession, limit: int) -> DueSavedSearchesResponse:
        rows = await self._repository.list_due(session, limit)
        items = [
            DueSavedSearch(
                id=row["id"],
                tenant_id=row["tenant_id"],
                name=row["name"],
                query=SavedSearchQuery.model_validate(row["query_json"]),
            )
            for row in rows
        ]
        return DueSavedSearchesResponse(total=len(items), items=items)

    async def record_matches(
        self, session: AsyncSession, saved_search_id: UUID, request: RecordMatchesRequest, now: datetime
    ) -> RecordMatchesResponse:
        """Record the open notices of one run; only notices not seen before raise SAVED_SEARCH_MATCH and routed events."""
        tenant_id = request.tenant_id
        await set_tenant_context(session, tenant_id)
        search = await self._repository.get_saved_search(session, tenant_id, saved_search_id)
        if search is None:
            raise HTTPException(status_code=404, detail="Saved search not found.")

        open_notices = [notice for notice in request.notices if is_open_notice(notice.deadline, now)]
        new_notices = await self._repository.insert_new_hits(session, tenant_id, saved_search_id, open_notices, now)
        await self._repository.mark_run(session, saved_search_id, now, len(open_notices))
        if new_notices:
            preview = [
                {"portal": n.portal, "external_ref": n.external_ref, "title": n.title}
                for n in new_notices[:_MATCH_PREVIEW]
            ]
            await self._record_change(
                session,
                tenant_id,
                REFRESH_ACTOR_ID,
                saved_search_id,
                "SAVED_SEARCH_MATCH",
                {"name": search.name, "new_matches": len(new_notices), "notices": preview},
            )
            # One routed event per new match and active rule; delivery resolves each rule's webhook.
            rules = await self._repository.active_rules_for_search(session, tenant_id, saved_search_id)
            for notice in new_notices:
                for rule in rules:
                    session.add(
                        OutboxEvent(
                            id=uuid4(),
                            tenant_id=tenant_id,
                            tender_id=None,
                            event_type="ROUTED_TENDER",
                            payload_json=routed_payload(rule.id, notice),
                            status="PENDING",
                        )
                    )
        await session.commit()
        return RecordMatchesResponse(
            saved_search_id=saved_search_id, open_matches=len(open_notices), new_matches=len(new_notices)
        )

    async def list_routing_rules(self, session: AsyncSession, tenant_id: UUID) -> RoutingRuleListResponse:
        await set_tenant_context(session, tenant_id)
        rows = await self._repository.list_routing_rules(session, tenant_id)
        results = await self._repository.latest_routed_results(session, tenant_id)
        items = [_rule_item(row, results.get(str(row.id))) for row in rows]
        return RoutingRuleListResponse(total=len(items), items=items)

    async def create_routing_rule(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        saved_search_id: UUID,
        payload: CreateRoutingRuleRequest,
    ) -> RoutingRuleItem:
        endpoint = f"POST:/api/v1/saved-searches/{saved_search_id}/routing-rules"
        request_hash = self._idempotency.compute_request_hash(
            {"saved_search_id": str(saved_search_id), **payload.model_dump(mode="json")}
        )
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return RoutingRuleItem.model_validate(cached)
        if await self._repository.get_saved_search(session, tenant_id, saved_search_id) is None:
            raise HTTPException(status_code=404, detail="Saved search not found.")

        row = await self._repository.add_routing_rule(
            session, tenant_id, saved_search_id, actor_id, payload.channel, payload.label, payload.webhook_env_key
        )
        result = _rule_item(row, None)
        await self._record_rule_change(
            session,
            tenant_id,
            actor_id,
            saved_search_id,
            row.id,
            "ROUTING_RULE_CREATED",
            {"channel": row.channel, "label": row.label},
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def update_routing_rule(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        rule_id: UUID,
        payload: UpdateRoutingRuleRequest,
    ) -> RoutingRuleItem:
        endpoint = f"PATCH:/api/v1/saved-searches/routing-rules/{rule_id}"
        changes = payload.model_dump(exclude_unset=True, exclude_none=True)
        request_hash = self._idempotency.compute_request_hash({"rule_id": str(rule_id), **changes})
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return RoutingRuleItem.model_validate(cached)

        row = await self._repository.get_routing_rule(session, tenant_id, rule_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Routing rule not found.")
        if "label" in changes:
            row.label = changes["label"]
        if "active" in changes:
            row.active = changes["active"]
        results = await self._repository.latest_routed_results(session, tenant_id)
        result = _rule_item(row, results.get(str(rule_id)))
        await self._record_rule_change(
            session, tenant_id, actor_id, row.saved_search_id, rule_id, "ROUTING_RULE_UPDATED", changes
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def delete_routing_rule(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        rule_id: UUID,
    ) -> DeleteRoutingRuleResponse:
        endpoint = f"DELETE:/api/v1/saved-searches/routing-rules/{rule_id}"
        request_hash = self._idempotency.compute_request_hash({"rule_id": str(rule_id)})
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return DeleteRoutingRuleResponse.model_validate(cached)

        row = await self._repository.get_routing_rule(session, tenant_id, rule_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Routing rule not found.")
        saved_search_id, label = row.saved_search_id, row.label
        await self._repository.delete_routing_rule(session, row)
        result = DeleteRoutingRuleResponse(id=rule_id)
        await self._record_rule_change(
            session, tenant_id, actor_id, saved_search_id, rule_id, "ROUTING_RULE_DELETED", {"label": label}
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def _authorize(self, session: AsyncSession, tenant_id: UUID, actor_id: UUID) -> None:
        # Checked before a replay: cached responses are not keyed by actor.
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})

    async def _cached(
        self, session: AsyncSession, tenant_id: UUID, idempotency_key: str, endpoint: str, request_hash: str
    ) -> dict[str, Any] | None:
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        return cached["body"] if cached is not None else None

    async def _save_response(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        idempotency_key: str,
        endpoint: str,
        request_hash: str,
        body: dict[str, Any],
    ) -> None:
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=body,
        )

    async def _record_change(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        saved_search_id: UUID,
        event_type: str,
        payload: dict[str, Any],
    ) -> None:
        """Outbox row and audit entry of one change, written in the caller's transaction."""
        details = {"saved_search_id": str(saved_search_id), **payload}
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=None,
                event_type=event_type,
                payload_json=details,
                status="PENDING",
            )
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=None,
            actor_id=actor_id,
            action=event_type,
            entity_type="saved_search",
            entity_id=saved_search_id,
            payload=details,
        )

    async def _record_rule_change(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        saved_search_id: UUID,
        rule_id: UUID,
        event_type: str,
        payload: dict[str, Any],
    ) -> None:
        """Outbox row and audit entry of one routing-rule change, in the caller's transaction."""
        details = {"saved_search_id": str(saved_search_id), "rule_id": str(rule_id), **payload}
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=None,
                event_type=event_type,
                payload_json=details,
                status="PENDING",
            )
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=None,
            actor_id=actor_id,
            action=event_type,
            entity_type="routing_rule",
            entity_id=rule_id,
            payload=details,
        )
