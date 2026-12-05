"""FastAPI router for tenant user management and credential verification."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.users.service import (
    CreateUserRequest,
    SessionVersionResponse,
    CreateUserResponse,
    UserListResponse,
    UserService,
    VerifiedUserResponse,
    VerifyCredentialsRequest,
)

router = APIRouter(prefix="/api/v1/users", tags=["users"])
_service = UserService()


@router.get("", response_model=UserListResponse)
async def list_users(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> UserListResponse:
    """List all users in the tenant."""
    return await _service.list_users(session=session, tenant_id=x_tenant_id)


@router.post(
    "",
    response_model=CreateUserResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_user(
    payload: CreateUserRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> CreateUserResponse:
    """Create a new user account in the tenant (AUTHORIZED_SIGNATORY only)."""
    return await _service.create_user(
        session=session,
        tenant_id=x_tenant_id,
        actor_id=x_actor_id,
        idempotency_key=idempotency_key,
        payload=payload,
    )


@router.get("/{user_id}/session-version", response_model=SessionVersionResponse)
async def get_session_version(
    user_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> SessionVersionResponse:
    """Current session version for the web sign-in check (every request of a signed-in user)."""
    return await _service.get_session_version(session=session, tenant_id=x_tenant_id, user_id=user_id)


@router.post("/{user_id}/revoke-sessions", response_model=SessionVersionResponse)
async def revoke_sessions(
    user_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> SessionVersionResponse:
    """End every session of a user at once (AUTHORIZED_SIGNATORY only)."""
    return await _service.revoke_sessions(
        session=session, tenant_id=x_tenant_id, actor_id=x_actor_id, user_id=user_id
    )


@router.post("/verify", response_model=VerifiedUserResponse)
async def verify_user_credentials(
    payload: VerifyCredentialsRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> VerifiedUserResponse:
    """Verify username and password for a DB-backed tenant user."""
    return await _service.verify_user_credentials(
        session=session,
        tenant_id=x_tenant_id,
        payload=payload,
    )
