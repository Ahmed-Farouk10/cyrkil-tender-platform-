"""Service layer for tenant user management and scrypt credential verification."""

import hashlib
import hmac
import os
import re
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.modules.audit.service import AuditService
from app.modules.users.repository import UserRepository

UserRole = Literal["TECHNICAL_BID_LEAD", "COMMERCIAL_LEAD", "AUTHORIZED_SIGNATORY"]

_USERNAME_RE = re.compile(r"^[a-z0-9._-]{2,40}$")
_SCRYPT_N = 16384
_SCRYPT_R = 8
_SCRYPT_P = 1
_SCRYPT_DKLEN = 32


def hash_password(password: str) -> str:
    """Hash a plaintext password using stdlib scrypt with a unique 16-byte salt."""
    salt = os.urandom(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=_SCRYPT_DKLEN,
    )
    return f"scrypt${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    """Verify a plaintext password against a stored scrypt$salt$dk string."""
    if not password or not stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "scrypt":
        return False
    try:
        salt = bytes.fromhex(parts[1])
        expected_dk = bytes.fromhex(parts[2])
    except ValueError:
        return False
    if not salt or len(expected_dk) != _SCRYPT_DKLEN:
        return False
    computed_dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=_SCRYPT_DKLEN,
    )
    return hmac.compare_digest(computed_dk, expected_dk)


# Unknown usernames are checked against this, so they cost the same as a wrong password.
_DUMMY_HASH = hash_password("unused-dummy-password")


class SessionVersionResponse(BaseModel):
    """The current session version of a user; a session is valid only while it matches."""

    user_id: UUID
    session_version: int


class CreateUserRequest(BaseModel):
    """Payload to create a new tenant user account."""

    username: str = Field(min_length=2, max_length=40)
    full_name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=254)
    role: UserRole
    password: str = Field(min_length=8, max_length=200)

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str) -> str:
        cleaned = value.strip()
        if not _USERNAME_RE.match(cleaned):
            raise ValueError("Username must match ^[a-z0-9._-]{2,40}$")
        return cleaned

    @field_validator("full_name", "email")
    @classmethod
    def validate_non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be empty")
        return cleaned

    @field_validator("email")
    @classmethod
    def validate_email_format(cls, value: str) -> str:
        if "@" not in value or "." not in value.split("@")[-1]:
            raise ValueError("Invalid email format")
        return value


class UserSummaryItem(BaseModel):
    """Public user summary (never exposes password_hash)."""

    id: UUID
    username: str | None
    full_name: str
    email: str
    role: str
    has_password: bool


class UserListResponse(BaseModel):
    """Response listing tenant users."""

    total: int
    users: list[UserSummaryItem]


class CreateUserResponse(BaseModel):
    """Response returned after creating a user account."""

    id: UUID
    username: str
    full_name: str
    email: str
    role: str
    has_password: bool


class VerifyCredentialsRequest(BaseModel):
    """Request body for verifying a user's username and password."""

    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=200)


class VerifiedUserResponse(BaseModel):
    """Authenticated user identity returned on valid credential verification."""

    id: UUID
    username: str
    full_name: str
    email: str
    role: str


class UserService:
    """Business logic for tenant user management and authentication."""

    def __init__(
        self,
        repository: UserRepository | None = None,
        audit_service: AuditService | None = None,
        idempotency_service: IdempotencyService | None = None,
    ) -> None:
        self._repository = repository or UserRepository()
        self._audit = audit_service or AuditService()
        self._idempotency = idempotency_service or IdempotencyService()

    async def list_users(
        self,
        session: AsyncSession,
        tenant_id: UUID,
    ) -> UserListResponse:
        """List all users in the tenant without exposing password hashes."""
        rows = await self._repository.list_users(session, tenant_id)
        items = [
            UserSummaryItem(
                id=row.id,
                username=row.username,
                full_name=row.full_name,
                email=row.email,
                role=row.role,
                has_password=bool(row.password_hash),
            )
            for row in rows
        ]
        return UserListResponse(total=len(items), users=items)

    async def get_session_version(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        user_id: UUID,
    ) -> SessionVersionResponse:
        user = await self._repository.get_user_by_id(session, tenant_id, user_id)
        if user is None:
            raise HTTPException(status_code=404, detail="User not found.")
        return SessionVersionResponse(user_id=user.id, session_version=user.session_version)

    async def revoke_sessions(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        user_id: UUID,
    ) -> SessionVersionResponse:
        """End all sessions of a user (AUTHORIZED_SIGNATORY only), recorded in the audit chain."""
        actor = await self._repository.get_user_by_id(session, tenant_id, actor_id)
        if actor is None or actor.role != "AUTHORIZED_SIGNATORY":
            raise HTTPException(
                status_code=403,
                detail={"code": "ROLE_NOT_PERMITTED", "required_roles": ["AUTHORIZED_SIGNATORY"]},
            )
        version = await self._repository.bump_session_version(session, tenant_id, user_id)
        if version is None:
            raise HTTPException(status_code=404, detail="User not found.")
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=None,
            actor_id=actor_id,
            action="SESSIONS_REVOKED",
            entity_type="USER",
            entity_id=user_id,
            payload={"session_version": version},
        )
        await session.commit()
        return SessionVersionResponse(user_id=user_id, session_version=version)

    async def create_user(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        payload: CreateUserRequest,
    ) -> CreateUserResponse:
        """Create a new tenant user (AUTHORIZED_SIGNATORY only, idempotent, audited)."""
        # Authorize before any replay, so a cached response never reaches a non-signatory.
        actor = await self._repository.get_user_by_id(session, tenant_id, actor_id)
        if actor is None or actor.role != "AUTHORIZED_SIGNATORY":
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "ROLE_NOT_PERMITTED",
                    "required_roles": ["AUTHORIZED_SIGNATORY"],
                    "actor_role": actor.role if actor else None,
                },
            )

        endpoint = "POST:/api/v1/users"
        # The password stays out of the stored hash: a fast digest of it would be guessable offline.
        request_hash = self._idempotency.compute_request_hash(
            payload.model_dump(exclude={"password"})
        )
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        if cached is not None:
            return CreateUserResponse.model_validate(cached["body"])

        existing = await self._repository.get_user_by_username(
            session, tenant_id, payload.username
        )
        if existing is not None:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "USERNAME_ALREADY_EXISTS",
                    "message": "Username already exists.",
                },
            )

        pw_hash = hash_password(payload.password)
        user = await self._repository.create_user(
            session=session,
            tenant_id=tenant_id,
            username=payload.username,
            full_name=payload.full_name,
            email=payload.email,
            role=payload.role,
            password_hash=pw_hash,
        )

        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=None,
            actor_id=actor_id,
            action="USER_CREATED",
            entity_type="user",
            entity_id=user.id,
            payload={
                "username": user.username,
                "full_name": user.full_name,
                "email": user.email,
                "role": user.role,
            },
        )

        response = CreateUserResponse(
            id=user.id,
            username=user.username or payload.username,
            full_name=user.full_name,
            email=user.email,
            role=user.role,
            has_password=True,
        )
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=201,
            response_body_json=response.model_dump(mode="json"),
        )
        await session.commit()
        return response

    async def verify_user_credentials(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        payload: VerifyCredentialsRequest,
    ) -> VerifiedUserResponse:
        """Verify username and password under tenant RLS."""
        username = payload.username.strip()
        user = await self._repository.get_user_by_username(session, tenant_id, username)
        stored = user.password_hash if user else None
        matches = verify_password(payload.password, stored or _DUMMY_HASH)
        if user is None or not stored or not matches:
            raise HTTPException(
                status_code=401,
                detail={
                    "code": "INVALID_CREDENTIALS",
                    "message": "Invalid username or password.",
                },
            )
        return VerifiedUserResponse(
            id=user.id,
            username=user.username or username,
            full_name=user.full_name,
            email=user.email,
            role=user.role,
        )
