"""Idempotency key verification and response caching service."""

from datetime import datetime, timedelta, timezone
import hashlib
import json
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import models as db_models


class IdempotencyService:
    """Persist and replay idempotent mutating endpoint responses per tenant."""

    @staticmethod
    def compute_request_hash(payload: Any) -> str:
        """Compute deterministic SHA-256 hex digest for a JSON-serializable payload."""
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    async def get_cached_response(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        idempotency_key: str,
        endpoint: str,
        request_hash: str,
    ) -> dict[str, Any] | None:
        """Return cached response if key matches; raise 409 on payload hash mismatch."""
        idempotency_model = db_models.IdempotencyKey
        now = datetime.now(timezone.utc)
        stmt = select(idempotency_model).where(
            idempotency_model.tenant_id == tenant_id,
            idempotency_model.idempotency_key == idempotency_key,
            idempotency_model.endpoint == endpoint,
            idempotency_model.expires_at > now,
        )
        record = (await session.execute(stmt)).scalar_one_or_none()
        if record is None:
            return None
        if record.request_hash != request_hash:
            raise HTTPException(
                status_code=409,
                detail="Idempotency key reused with a different request payload.",
            )
        return {
            "status_code": record.response_status,
            "body": record.response_body_json,
        }

    async def save_response(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        idempotency_key: str,
        endpoint: str,
        request_hash: str,
        response_status: int,
        response_body_json: dict[str, Any] | list[Any],
        ttl_seconds: int = 86400,
    ) -> None:
        """Store an idempotency record for subsequent replay."""
        idempotency_model = db_models.IdempotencyKey
        record = idempotency_model(
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=response_status,
            response_body_json=response_body_json,
            expires_at=datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds),
        )
        session.add(record)
        await session.flush()
