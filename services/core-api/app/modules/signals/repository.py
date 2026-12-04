"""SQL for signal reviews. Row-level security isolates tenants; the caller sets the tenant context first."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import SignalReview, User


class SignalReviewRepository:
    async def get(self, session: AsyncSession, tenant_id: UUID, signal_source: str, signal_id: str) -> SignalReview | None:
        stmt = select(SignalReview).where(
            SignalReview.tenant_id == tenant_id,
            SignalReview.signal_source == signal_source,
            SignalReview.signal_id == signal_id,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def all_reviews(self, session: AsyncSession, tenant_id: UUID) -> Sequence[SignalReview]:
        stmt = (
            select(SignalReview)
            .where(SignalReview.tenant_id == tenant_id)
            .order_by(SignalReview.reviewed_at.desc(), SignalReview.signal_id)
        )
        return (await session.execute(stmt)).scalars().all()

    async def user_names(self, session: AsyncSession, ids: set[UUID]) -> dict[UUID, str]:
        if not ids:
            return {}
        stmt = select(User.id, User.full_name).where(User.id.in_(ids))
        return {user_id: name for user_id, name in (await session.execute(stmt)).all()}
