"""Webhook delivery of outbox events (Slack incoming-webhook compatible)."""

import asyncio
import logging
from typing import Any

import httpx

from app.db.models import OutboxEvent, Tender

SEND_TIMEOUT_SECONDS = 5.0
_DETAIL_KEYS = (
    "addendum_ref", "version_number", "section_key", "from_status", "to_status", "external_ref", "closing_at_utc",
)

# httpx logs full request URLs at INFO, and a webhook URL is itself the credential.
logging.getLogger("httpx").setLevel(logging.WARNING)


def summarize(event: OutboxEvent, tender: Tender | None) -> str:
    """Human-readable one-liner, escaped so source text cannot trigger Slack mentions or links."""
    parts = [f"CYRKIL Tenders: {event.event_type.replace('_', ' ').capitalize()}"]
    if tender is not None:
        badge = f" [{tender.seed_badge or 'SIMULATED TRIAL SEED'}]" if tender.is_simulated_seed else ""
        parts.append(f"{tender.external_ref}{badge}")
    parts += [f"{key}: {event.payload_json[key]}" for key in _DETAIL_KEYS if key in event.payload_json]
    return " | ".join(parts).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


async def send_message(url: str, body: dict[str, Any]) -> str | None:
    """POST a Slack or Teams message body; None on success, else a short code that never contains the URL."""
    try:
        async with asyncio.timeout(SEND_TIMEOUT_SECONDS):
            async with httpx.AsyncClient(timeout=SEND_TIMEOUT_SECONDS) as client:
                response = await client.post(url, json=body)
    except Exception as exc:
        return type(exc).__name__[:200]
    return None if response.is_success else f"HTTP {response.status_code}"


async def send_webhook(url: str, summary: str, event: dict[str, Any]) -> str | None:
    """POST the event; return None on success, else a short error that never contains the URL."""
    try:
        async with asyncio.timeout(SEND_TIMEOUT_SECONDS):
            async with httpx.AsyncClient(timeout=SEND_TIMEOUT_SECONDS) as client:
                response = await client.post(url, json={"text": summary, "event": event})
                if response.status_code in (400, 422):
                    # Targets with a strict schema reject the extra key: fall back to text only.
                    response = await client.post(url, json={"text": summary})
    except Exception as exc:  # exception messages can embed the URL, so keep only the type
        return type(exc).__name__[:200]
    return None if response.is_success else f"HTTP {response.status_code}"
