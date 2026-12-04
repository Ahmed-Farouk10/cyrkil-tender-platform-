"""Service helpers and cursor logic for tenant outbox alerts."""

from datetime import UTC, datetime, timedelta
import logging
import os
import random
import time
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.metrics import OUTBOX_DELIVERED, OUTBOX_DELIVERY_FAILURES
from app.db.models import OutboxEvent
from app.modules.alerts import delivery, repository
from app.modules.alerts.rules import FINAL_CODES, WAITING_CODES, channel_body, route_target, routed_text

logger = logging.getLogger("cyrkil.outbox")

DISPATCH_BATCH_LIMIT = 50
# Stop picking up new events after this long, so a slow webhook cannot outlive the caller's timeout.
DISPATCH_BUDGET_SECONDS = 40.0
MAX_DELIVERY_ATTEMPTS = 5
BACKOFF_BASE_SECONDS = 300
# A routed event waiting for its channel is re-checked this often; waiting is not a failed try.
WAITING_RETRY_SECONDS = 3600
ROUTED_TENDER = "ROUTED_TENDER"


def webhook_url() -> str:
    return settings.outbox_webhook_url.lstrip("\ufeff").strip()


def dispatch_token() -> str:
    return settings.outbox_dispatch_token.lstrip("\ufeff").strip()


def delivery_enabled() -> bool:
    return bool(webhook_url() and dispatch_token())


def retry_delay(attempts: int) -> timedelta:
    """Exponential backoff (5, 10, 20, 40 minutes) plus up to 25% jitter."""
    return timedelta(seconds=BACKOFF_BASE_SECONDS * 2 ** (attempts - 1) * (1 + random.random() / 4))


def format_event_cursor(created_at: datetime, event_id: UUID) -> str:
    """Encode an outbox event's (created_at, id) position as an SSE id string."""
    return f"{created_at.isoformat()}|{event_id}"


def parse_event_cursor(raw: str | None) -> tuple[datetime, UUID] | None:
    """Decode an SSE Last-Event-ID header into a (created_at, id) cursor."""
    if not raw or not raw.strip():
        return None
    if "|" not in raw:
        return None
    ts_part, id_part = raw.strip().split("|", 1)
    try:
        parsed_dt = datetime.fromisoformat(ts_part)
        if parsed_dt.tzinfo is None:
            parsed_dt = parsed_dt.replace(tzinfo=UTC)
        parsed_id = UUID(id_part)
    except ValueError:
        return None
    return (parsed_dt, parsed_id)


def serialize_event(ev: OutboxEvent) -> dict[str, Any]:
    """Serialize an OutboxEvent ORM row for SSE JSON delivery."""
    return {
        "id": str(ev.id),
        "tenant_id": str(ev.tenant_id),
        "tender_id": str(ev.tender_id) if ev.tender_id else None,
        "event_type": ev.event_type,
        "payload_json": ev.payload_json,
        "status": ev.status,
        "scheduled_for_utc": ev.scheduled_for_utc.isoformat() if ev.scheduled_for_utc else None,
        "created_at": ev.created_at.isoformat() if ev.created_at else None,
    }


class AlertsService:
    """Application service coordinating outbox alert queries and SSE cursors."""

    async def list_tender_alerts(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> list[OutboxEvent]:
        return await repository.list_tender_outbox_events(session, tenant_id, tender_id)

    async def list_events_after(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        after: tuple[datetime, UUID] | None = None,
    ) -> list[OutboxEvent]:
        return await repository.list_outbox_events_after(session, tenant_id, after)

    async def dispatch_pending(self, session: AsyncSession, url: str) -> tuple[int, int]:
        """Deliver due events, one locked transaction each; return (delivered, failed) counts.

        At-least-once: if the commit fails after the webhook accepted an event, it is sent again
        (receivers can deduplicate on event.id).
        """
        refs = await repository.list_due_event_refs(session, DISPATCH_BATCH_LIMIT)
        await session.commit()
        delivered = failed = 0
        started = time.monotonic()
        for event_id, tenant_id in refs:
            if time.monotonic() - started > DISPATCH_BUDGET_SECONDS:
                break
            event = await repository.lock_due_event(session, tenant_id, event_id)
            if event is None:
                await session.rollback()
                continue
            if event.event_type == ROUTED_TENDER:
                error = await _send_routed(session, event)
                if error in WAITING_CODES:
                    event.last_error = error
                    event.next_attempt_at = datetime.now(UTC) + timedelta(seconds=WAITING_RETRY_SECONDS)
                    await session.commit()
                    continue
                if error in FINAL_CODES:
                    event.status, event.last_error, event.next_attempt_at = "FAILED", error, None
                    failed += 1
                    OUTBOX_DELIVERY_FAILURES.inc()
                    logger.warning("routed_delivery_refused", extra={"event_id": str(event_id), "error": error})
                    await session.commit()
                    continue
            else:
                if not url:
                    # shortcut: with no default webhook these stay pending and can crowd the batch limit; upgrade by filtering event types in SQL.
                    await session.rollback()
                    continue
                tender = await repository.get_tender(session, event.tender_id) if event.tender_id else None
                error = await delivery.send_webhook(url, delivery.summarize(event, tender), serialize_event(event))
            if error is None:
                event.status = "DELIVERED"
                event.delivered_at = datetime.now(UTC)
                event.last_error = event.next_attempt_at = None
                delivered += 1
                OUTBOX_DELIVERED.inc()
            else:
                event.attempts += 1
                event.last_error = error
                if event.attempts >= MAX_DELIVERY_ATTEMPTS:
                    event.status = "FAILED"
                    event.next_attempt_at = None
                else:
                    event.next_attempt_at = datetime.now(UTC) + retry_delay(event.attempts)
                failed += 1
                OUTBOX_DELIVERY_FAILURES.inc()
                logger.warning("outbox_delivery_failed", extra={"event_id": str(event_id), "error": error})
            await session.commit()
        return delivered, failed


async def _send_routed(session: AsyncSession, event: OutboxEvent) -> str | None:
    """Send one routed match to its rule's webhook. None when sent; else a code, and nothing was posted."""
    rule = await repository.get_routing_rule(session, event.tenant_id, UUID(event.payload_json["rule_id"]))
    if rule is None:
        return "RULE_REMOVED"
    target, code = route_target(rule.active, rule.webhook_env_key, os.environ)
    if target is None:
        return code
    return await delivery.send_message(target, channel_body(rule.channel, routed_text(event.payload_json)))
