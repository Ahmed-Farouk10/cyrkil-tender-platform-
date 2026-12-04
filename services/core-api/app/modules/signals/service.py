"""Signal review: a person confirms or dismisses an early signal. Each decision is audited and queued in the outbox."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import OutboxEvent, SignalReview
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.governance.repository import GovernanceRepository
from app.modules.signals.repository import SignalReviewRepository
from app.modules.signals.rules import clean_note, note_problem
from app.modules.signals.schemas import SignalReviewItem, SignalReviewRequest, SignalReviewsResponse

REVIEW_ENDPOINT = "POST:/api/v1/signals/reviews"
REVIEW_ACTION = "SIGNAL_REVIEWED"


def _item(row: SignalReview, names: dict[UUID, str]) -> SignalReviewItem:
    return SignalReviewItem(
        signal_source=row.signal_source,
        signal_id=row.signal_id,
        status=row.status,
        note=row.note,
        reviewed_by=row.reviewed_by,
        reviewed_by_name=names.get(row.reviewed_by),
        reviewed_at=row.reviewed_at,
    )


class SignalReviewService:
    def __init__(
        self,
        repository: SignalReviewRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
    ) -> None:
        self._repository = repository or SignalReviewRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()

    async def list_reviews(self, session: AsyncSession, tenant_id: UUID) -> SignalReviewsResponse:
        await set_tenant_context(session, tenant_id)
        rows = await self._repository.all_reviews(session, tenant_id)
        names = await self._repository.user_names(session, {r.reviewed_by for r in rows})
        return SignalReviewsResponse(items=[_item(row, names) for row in rows])

    async def record_review(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        payload: SignalReviewRequest,
    ) -> SignalReviewItem:
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=REVIEW_ENDPOINT,
            request_hash=request_hash,
        )
        if cached is not None:
            return SignalReviewItem.model_validate(cached["body"])

        problem = note_problem(payload.status, payload.note)
        if problem is not None:
            raise HTTPException(status_code=422, detail={"code": problem})

        now = datetime.now(UTC)
        note = clean_note(payload.note)
        row = await self._repository.get(session, tenant_id, payload.signal_source, payload.signal_id)
        previous = row.status if row is not None else None
        if row is None:
            row = SignalReview(
                id=uuid4(),
                tenant_id=tenant_id,
                signal_source=payload.signal_source,
                signal_id=payload.signal_id,
                status=payload.status,
                note=note,
                reviewed_by=actor_id,
                reviewed_at=now,
            )
            session.add(row)
        else:
            row.status = payload.status
            row.note = note
            row.reviewed_by = actor_id
            row.reviewed_at = now
        await session.flush()

        event = {
            "signal_source": payload.signal_source,
            "signal_id": payload.signal_id,
            "status": payload.status,
            "previous_status": previous,
        }
        session.add(
            OutboxEvent(id=uuid4(), tenant_id=tenant_id, tender_id=None, event_type=REVIEW_ACTION, payload_json=event)
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=None,
            actor_id=actor_id,
            action=REVIEW_ACTION,
            entity_type="signal_review",
            entity_id=row.id,
            payload={"entity_id": str(row.id), **event},
        )
        names = await self._repository.user_names(session, {actor_id})
        result = _item(row, names)
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=REVIEW_ENDPOINT,
            request_hash=request_hash,
            response_status=200,
            response_body_json=result.model_dump(mode="json"),
        )
        await session.commit()
        return result

    async def _authorize(self, session: AsyncSession, tenant_id: UUID, actor_id: UUID) -> None:
        """Known user only. Checked before a replay, since cached responses are not keyed by actor."""
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})
