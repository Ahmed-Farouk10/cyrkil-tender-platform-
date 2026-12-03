"""Private tenders: a tender a tenant enters by hand, in the same workspace as imported ones.

Any signed-in tenant user may create one for now. Who may post to it is an open owner decision, stated in the PR.
"""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import OutboxEvent
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.governance.repository import GovernanceRepository
from app.modules.private_requests.repository import PrivateRequestsRepository
from app.modules.private_requests.schemas import CreatePrivateTenderRequest, PrivateTenderItem


class PrivateRequestsService:
    def __init__(
        self,
        repository: PrivateRequestsRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
    ) -> None:
        self._repository = repository or PrivateRequestsRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()

    async def create(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        payload: CreatePrivateTenderRequest,
    ) -> PrivateTenderItem:
        endpoint = "POST:/api/v1/private-tenders"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        if cached is not None:
            return PrivateTenderItem.model_validate(cached["body"])

        tender = await self._repository.add_tender(
            session,
            tenant_id,
            {
                "external_ref": f"PRIVATE-{uuid4().hex[:10].upper()}",
                "source_portal": "PRIVATE",
                "title": payload.title,
                "buyer_name": payload.buyer_name,
                "buyer_country": payload.buyer_country,
                "sector_code": payload.sector_code,
                "is_simulated_seed": False,
                "status": "DRAFT",
                "notice_status": "OPEN",
            },
        )
        version = await self._repository.add_first_version(
            session,
            tenant_id,
            tender.id,
            payload.closing_at_utc,
            payload.closing_time_published,
            payload.buyer_timezone,
        )
        tender.current_version_id = version.id
        await session.flush()
        await self._repository.add_items(session, tenant_id, version.id, payload.items)

        result = PrivateTenderItem(
            tender_id=tender.id,
            external_ref=tender.external_ref,
            title=tender.title,
            source_portal=tender.source_portal,
            status=tender.status,
            created_at=datetime.now(UTC),
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender.id,
            actor_id=actor_id,
            action="PRIVATE_TENDER_CREATED",
            entity_type="tender",
            entity_id=tender.id,
            payload={
                "external_ref": tender.external_ref,
                "sector_code": payload.sector_code,
                "items_entered": len(payload.items),
            },
        )
        # Same transaction as the tender and its audit row: the outbox is how other parts learn of the new tender.
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender.id,
                event_type="PRIVATE_TENDER_CREATED",
                payload_json={"entity_type": "tender", "entity_id": str(tender.id), "external_ref": tender.external_ref},
                status="PENDING",
            )
        )
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=result.model_dump(mode="json"),
        )
        await session.commit()
        return result
