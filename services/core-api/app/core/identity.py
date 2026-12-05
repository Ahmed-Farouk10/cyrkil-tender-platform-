"""Identity headers: tenant and actor must be well-formed UUIDs that exist; otherwise 401/403, never 500."""

from uuid import UUID

from fastapi import HTTPException, Request
from sqlalchemy import select

from app.db.models import Tenant, User
from app.db.rls import set_tenant_context
from app.db.session import AsyncSessionLocal


async def require_known_identity(request: Request) -> None:
    raw_tenant = request.headers.get("X-Tenant-ID")
    raw_actor = request.headers.get("X-Actor-ID")
    if raw_tenant is None and raw_actor is None:
        return  # routes without identity headers (health, metrics) decide for themselves
    try:
        tenant_id = UUID(raw_tenant) if raw_tenant is not None else None
        actor_id = UUID(raw_actor) if raw_actor is not None else None
    except ValueError:
        raise HTTPException(status_code=401, detail={"code": "INVALID_IDENTITY"}) from None
    if tenant_id is None:
        raise HTTPException(status_code=401, detail={"code": "INVALID_IDENTITY"})

    async with AsyncSessionLocal() as session:
        await set_tenant_context(session, tenant_id)
        if (await session.execute(select(Tenant.id).where(Tenant.id == tenant_id))).first() is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_TENANT"})
        if actor_id is not None:
            found = select(User.id).where(User.tenant_id == tenant_id, User.id == actor_id)
            if (await session.execute(found)).first() is None:
                raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})
