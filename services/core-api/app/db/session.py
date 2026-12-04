"""Async SQLAlchemy engine and session factory using non-superuser cyrkil_app."""

import asyncio
from collections.abc import AsyncGenerator
from typing import Any
from uuid import uuid4

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.util import await_only

from app.config import settings
from app.db.urls import asyncpg_url

engine = create_async_engine(
    asyncpg_url(settings.database_app_url),
    pool_size=10,
    max_overflow=20,
    pool_timeout=30,
    pool_recycle=1800,
    pool_pre_ping=True,
    # Unique statement names stay valid behind a transaction pooler (Neon's pooled endpoint).
    connect_args={"prepared_statement_name_func": lambda: f"__asyncpg_{uuid4()}__"},
)
# Neon suspends an idle database and answers the first connections with this error while it wakes (a few seconds).
_WAKING = "to become active"
WAKE_DELAYS_SECONDS = (1.0, 2.0, 4.0)


def connect_with_wake_retry(connect: Any, cargs: tuple[Any, ...], cparams: dict[str, Any]) -> Any:
    """Open a connection, waiting out a suspended database instead of failing the request. Other errors raise."""
    for delay in WAKE_DELAYS_SECONDS:
        try:
            return connect(*cargs, **cparams)
        except Exception as exc:
            if _WAKING not in str(exc):
                raise
            await_only(asyncio.sleep(delay))
    return connect(*cargs, **cparams)


@event.listens_for(engine.sync_engine, "do_connect")
def _connect(dialect: Any, _record: Any, cargs: tuple[Any, ...], cparams: dict[str, Any]) -> Any:
    return connect_with_wake_retry(dialect.connect, cargs, cparams)


AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db_session() -> AsyncGenerator[AsyncSession, None]:
    """Yield an async database session."""
    async with AsyncSessionLocal() as session:
        yield session
