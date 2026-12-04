"""Screening, human decisions and source provenance."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import OutboxEvent, SanctionsScreening
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.governance.service import SIGNATORY_ROLE
from app.modules.sanctions.repository import SOURCE_URLS, SanctionsRepository
from app.modules.sanctions.rules import LISTS, is_stale, normalize_name, screen
from app.modules.sanctions.schemas import ListStatus, ListStatuses, ReviewRequest, Screening, ScreeningRecord, SubjectType
from app.modules.users.repository import UserRepository


class SanctionsService:
    def __init__(self) -> None:
        self.repository = SanctionsRepository()
        self._audit = AuditService()
        self._idempotency = IdempotencyService()
        self._users = UserRepository()

    async def screen_name(self, session: AsyncSession, name: str) -> Screening:
        entries, dates = await self.repository.entries(session)
        return screen(name, entries, dates, datetime.now(UTC))

    async def sources(self, session: AsyncSession) -> ListStatuses:
        attempts = await self.repository.runs(session, successful=False)
        successes = await self.repository.runs(session, successful=True)
        now = datetime.now(UTC)
        items = []
        for source in LISTS:
            attempt, last = attempts.get(source), successes.get(source)
            status = "NOT_CONNECTED"
            if last is not None:
                status = "STALE" if is_stale(last.fetched_at, now) else "CURRENT"
            items.append(ListStatus(
                list=source, source_url=SOURCE_URLS[source], status=status, rows=last.rows if last else 0,
                last_refresh=last.fetched_at if last else None, last_attempt=attempt.fetched_at if attempt else None,
                error=attempt.error if attempt else "NOT_REFRESHED",
            ))
        return ListStatuses(items=items)

    async def latest(
        self, session: AsyncSession, tenant_id: UUID, kind: SubjectType, subject_id: UUID
    ) -> ScreeningRecord | None:
        await set_tenant_context(session, tenant_id)
        subject = await self.repository.subject(session, tenant_id, kind, subject_id)
        if subject is None:
            raise HTTPException(404, detail={"code": "SANCTIONS_SUBJECT_NOT_FOUND"})
        row = await self.repository.latest(session, tenant_id, subject[0], subject[1])
        return ScreeningRecord.model_validate(row.result) if row else None

    async def mutate(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, kind: SubjectType, subject_id: UUID,
        key: str, review: ReviewRequest | None = None,
    ) -> ScreeningRecord:
        actor = await self._users.get_user_by_id(session, tenant_id, actor_id)
        if actor is None or (review is not None and actor.role not in {SIGNATORY_ROLE, "ADMIN"}):
            raise HTTPException(403, detail={"code": "SANCTIONS_ROLE_NOT_PERMITTED"})

        # Serialize requests across linked subjects and writes to the tenant's non-tender audit chain.
        await self.repository.lock(session, f"sanctions-tenant:{tenant_id}")
        subject = await self.repository.subject(session, tenant_id, kind, subject_id)
        if subject is None:
            raise HTTPException(404, detail={"code": "SANCTIONS_SUBJECT_NOT_FOUND"})
        canonical_kind, canonical_id, name, linked = subject
        endpoint = f"sanctions:{canonical_kind}:{canonical_id}:{'review' if review else 'screen'}"
        request_hash = self._idempotency.compute_request_hash({"actor": actor_id, "review": review.model_dump(mode="json") if review else None})
        cached = await self._idempotency.get_cached_response(session, tenant_id, key, endpoint, request_hash)
        if cached is not None:
            return ScreeningRecord.model_validate(cached["body"])

        previous = await self.repository.latest(session, tenant_id, canonical_kind, canonical_id)
        now = datetime.now(UTC)
        if previous and now <= previous.created_at:
            now = previous.created_at + timedelta(microseconds=1)
        record_id = uuid4()
        if review is not None:
            if previous is None or previous.id != review.screening_id:
                raise HTTPException(409, detail={"code": "SANCTIONS_REVIEW_OUTDATED"})
            evidence = ScreeningRecord.model_validate(previous.result)
            if evidence.screened_name != name:
                raise HTTPException(409, detail={"code": "SANCTIONS_REVIEW_OUTDATED"})
            record = evidence.model_copy(update={
                "id": record_id, "decision": review.decision, "note": review.note, "reviewed_by": actor_id,
                "reviewed_at": now, "screening_id": evidence.screening_id or evidence.id,
            })
        else:
            if not normalize_name(name):
                raise HTTPException(422, detail={"code": "SANCTIONS_NAME_REQUIRED"})
            result = await self.screen_name(session, name)
            record = ScreeningRecord(id=record_id, checked_at=now, screened_name=name, **result.model_dump())

        if linked is not None:
            if review is not None:
                linked.sanctions_screening_status = "CLEAR" if review.decision == "CLEARED" else "BLOCKED"
            elif linked.sanctions_screening_status not in {"BLOCKED", "FLAGGED"}:
                linked.sanctions_screening_status = "NEEDS_REVIEW"
            linked.sanctions_checked_at = record.checked_at
            linked.sanctions_source = "OFFICIAL_SANCTIONS_LISTS"

        payload = record.model_dump(mode="json")
        session.add(SanctionsScreening(
            id=record_id, tenant_id=tenant_id, subject_type=canonical_kind, subject_id=canonical_id,
            actor_id=actor_id, result=payload, created_at=now,
        ))
        action = "SANCTIONS_REVIEWED" if review else "SANCTIONS_SCREENED"
        session.add(OutboxEvent(
            id=uuid4(), tenant_id=tenant_id, event_type=action, status="PENDING",
            payload_json={
                "entity_type": canonical_kind, "entity_id": str(canonical_id), "record_id": str(record_id),
                "status": record.status, "decision": record.decision,
            },
        ))
        await self._audit.append_audit_event(session, tenant_id, None, actor_id, action, canonical_kind, canonical_id, payload)
        await self._idempotency.save_response(session, tenant_id, key, endpoint, request_hash, 200, payload)
        await session.commit()
        return record
