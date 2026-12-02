"""HTTP middleware for X-Request-ID correlation, rate limiting, and CORS."""

from collections import defaultdict, deque
import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.responses import Response
from starlette.types import ASGIApp

from app.config import settings
from app.core.logging import request_id_ctx

logger = logging.getLogger("cyrkil.http")


class RequestIdMiddleware(BaseHTTPMiddleware):
    """Propagate or generate X-Request-ID and emit structured request summary logs."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
        token = request_id_ctx.set(request_id)
        start = time.perf_counter()
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
            response.headers["X-Request-ID"] = request_id
            return response
        finally:
            duration_ms = round((time.perf_counter() - start) * 1000, 2)
            logger.info(
                "http_request",
                extra={
                    "method": request.method,
                    "path": request.url.path,
                    "status_code": status_code,
                    "duration_ms": duration_ms,
                    "client_ip": request.client.host if request.client else "unknown",
                },
            )
            request_id_ctx.reset(token)


class RateLimitMiddleware(BaseHTTPMiddleware):
    """In-memory sliding-window rate limiter keyed by client IP."""

    def __init__(self, app: ASGIApp, rpm: int | None = None) -> None:
        super().__init__(app)
        self.rpm = rpm if rpm is not None else settings.rate_limit_rpm
        self._windows: dict[str, deque[float]] = defaultdict(deque)

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        client_ip = request.client.host if request.client else "unknown"
        now = time.monotonic()
        cutoff = now - 60.0
        window = self._windows[client_ip]
        while window and window[0] <= cutoff:
            window.popleft()

        if len(window) >= self.rpm:
            return JSONResponse(status_code=429, content={"detail": "Too Many Requests"})

        window.append(now)
        return await call_next(request)


def configure_cors(app: FastAPI) -> None:
    """Attach CORSMiddleware using configured allowed origins."""
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
