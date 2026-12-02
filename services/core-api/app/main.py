"""FastAPI application entrypoint for CYRKIL Core API."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.core.logging import configure_logging
from app.core.middleware import RateLimitMiddleware, RequestIdMiddleware, configure_cors
from app.db.session import AsyncSessionLocal, engine
from app.modules.tenders.router import router as tenders_router


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Configure structured logging on startup and dispose DB engine on shutdown."""
    configure_logging()
    try:
        yield
    finally:
        await engine.dispose()


def create_app() -> FastAPI:
    """Build and configure the FastAPI application."""
    application = FastAPI(title="CYRKIL Core API", version="0.1.0", lifespan=lifespan)

    configure_cors(application)
    application.add_middleware(RateLimitMiddleware)
    application.add_middleware(RequestIdMiddleware)

    @application.get("/healthz")
    async def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @application.get("/readyz")
    async def readyz() -> JSONResponse:
        try:
            async with AsyncSessionLocal() as session:
                await session.execute(text("SELECT 1"))
            return JSONResponse(status_code=200, content={"status": "ready"})
        except Exception:
            return JSONResponse(status_code=503, content={"status": "unavailable"})

    application.include_router(tenders_router)
    return application


app = create_app()
