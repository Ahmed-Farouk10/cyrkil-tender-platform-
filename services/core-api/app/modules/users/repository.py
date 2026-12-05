"""Data access repository for tenant users under PostgreSQL RLS."""

from uuid import UUID, uuid4

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import User
from app.db.rls import set_tenant_context


class UserRepository:
    """RLS-scoped repository for tenant user accounts."""

    async def list_users(self, session: AsyncSession, tenant_id: UUID) -> list[User]:
        """List all users in the tenant ordered by full name."""
        await set_tenant_context(session, tenant_id)
        stmt = (
            select(User)
            .where(User.tenant_id == tenant_id)
            .order_by(User.full_name.asc(), User.id.asc())
        )
        return list((await session.execute(stmt)).scalars().all())

    async def get_user_by_id(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        user_id: UUID,
    ) -> User | None:
        """Fetch a single user by UUID within the tenant."""
        await set_tenant_context(session, tenant_id)
        stmt = select(User).where(User.tenant_id == tenant_id, User.id == user_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def bump_session_version(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        user_id: UUID,
    ) -> int | None:
        """End every session of the user: the new version no longer matches any cookie issued before."""
        await set_tenant_context(session, tenant_id)
        stmt = (
            update(User)
            .where(User.tenant_id == tenant_id, User.id == user_id)
            .values(session_version=User.session_version + 1)
            .returning(User.session_version)
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_user_by_username(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        username: str,
    ) -> User | None:
        """Fetch a user by case-insensitive username within the tenant."""
        await set_tenant_context(session, tenant_id)
        stmt = select(User).where(
            User.tenant_id == tenant_id,
            User.username.is_not(None),
            func.lower(User.username) == username.lower(),
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def create_user(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        username: str,
        full_name: str,
        email: str,
        role: str,
        password_hash: str,
    ) -> User:
        """Insert a new user record within the tenant and flush."""
        await set_tenant_context(session, tenant_id)
        user = User(
            id=uuid4(),
            tenant_id=tenant_id,
            username=username,
            full_name=full_name,
            email=email,
            role=role,
            password_hash=password_hash,
        )
        session.add(user)
        await session.flush()
        return user
