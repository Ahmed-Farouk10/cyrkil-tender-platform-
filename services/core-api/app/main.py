"""FastAPI application entrypoint for CYRKIL Core API."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.responses import JSONResponse, Response
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from sqlalchemy import text

from app.core.ai_client import AiWorkerClient
from app.core.identity import require_known_identity
from app.core.logging import configure_logging
from app.core.middleware import RateLimitMiddleware, RequestIdMiddleware, configure_cors
from app.core.service_auth import BffSecretMiddleware
from app.db.session import AsyncSessionLocal, engine
from app.modules.alerts.router import router as alerts_router
from app.modules.analytics.router import router as analytics_router
from app.modules.audit.router import internal_router as audit_internal_router
from app.modules.network.router import router as network_router
from app.modules.audit.router import router as audit_router
from app.modules.costing.router import router as costing_router
from app.modules.diff.router import router as diff_router
from app.modules.governance.router import router as governance_router
from app.modules.organisations.router import router as organisations_router
from app.modules.items.router import router as items_router
from app.modules.partners.router import router as partners_router
from app.modules.readiness.router import router as readiness_router
from app.modules.saved_searches.router import internal_router as saved_search_matcher_router
from app.modules.supplier_qualification.router import router as qualification_router
from app.modules.bid_file.router import router as bid_file_router
from app.modules.shipping_requirements.router import router as shipping_requirements_router
from app.modules.document_history.router import router as document_history_router
from app.modules.bid_inputs.router import router as bid_inputs_router
from app.modules.ocds.router import router as ocds_router
from app.modules.signals.router import router as signals_router
from app.modules.exec_brief.router import router as exec_brief_router
from app.modules.sector_fields.router import router as sector_fields_router
from app.modules.reports.router import router as reports_router
from app.modules.document_qa.router import router as document_qa_router
from app.modules.private_requests.router import router as private_requests_router
from app.modules.saved_searches.router import router as saved_searches_router
from app.modules.sanctions.router import router as sanctions_router
from app.modules.sources.router import router as sources_router
from app.modules.suppliers.router import router as suppliers_router
from app.modules.tenders.router import internal_router as tender_refresh_router
from app.modules.tenders.router import router as tenders_router
from app.modules.users.router import router as users_router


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
    application = FastAPI(
        title="CYRKIL Core API",
        version="0.1.0",
        lifespan=lifespan,
        dependencies=[Depends(require_known_identity)],
    )

    configure_cors(application)
    application.add_middleware(RateLimitMiddleware)
    application.add_middleware(RequestIdMiddleware)
    application.add_middleware(BffSecretMiddleware)  # added last, so it runs first

    @application.get("/healthz")
    async def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @application.get("/metrics", include_in_schema=False)
    async def metrics() -> Response:
        return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)

    @application.get("/readyz")
    async def readyz() -> JSONResponse:
        try:
            async with AsyncSessionLocal() as session:
                await session.execute(text("SELECT 1"))
            return JSONResponse(status_code=200, content={"status": "ready"})
        except Exception:
            return JSONResponse(status_code=503, content={"status": "unavailable"})

    @application.get("/api/v1/system/ai-worker")
    async def ai_worker_health() -> JSONResponse:
        """Probe the internal ai-worker over its binding (the sidecar has no public route)."""
        try:
            return JSONResponse(status_code=200, content={"ai_worker": await AiWorkerClient().healthz()})
        except Exception:
            return JSONResponse(status_code=503, content={"ai_worker": {"status": "unreachable"}})

    application.include_router(tenders_router)
    application.include_router(items_router)
    application.include_router(tender_refresh_router)
    application.include_router(sources_router)
    application.include_router(sanctions_router)
    application.include_router(governance_router)
    application.include_router(diff_router)
    application.include_router(audit_router)
    application.include_router(audit_internal_router)
    application.include_router(alerts_router)
    application.include_router(suppliers_router)
    application.include_router(partners_router)
    application.include_router(costing_router)
    application.include_router(readiness_router)
    application.include_router(users_router)
    application.include_router(saved_searches_router)
    application.include_router(saved_search_matcher_router)
    application.include_router(analytics_router)
    application.include_router(network_router)
    application.include_router(qualification_router)
    application.include_router(bid_file_router)
    application.include_router(shipping_requirements_router)
    application.include_router(document_history_router)
    application.include_router(private_requests_router)
    application.include_router(document_qa_router)
    application.include_router(bid_inputs_router)
    application.include_router(organisations_router)
    application.include_router(signals_router)
    application.include_router(ocds_router)
    application.include_router(reports_router)
    application.include_router(exec_brief_router)
    application.include_router(sector_fields_router)
    return application


app = create_app()
