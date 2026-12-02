"""HTTP middleware for X-Request-ID correlation, rate limiting, and CORS."""

from collections import OrderedDict, deque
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
from app.core.metrics import HTTP_REQUEST_DURATION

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
            elapsed = time.perf_counter() - start
            duration_ms = round(elapsed * 1000, 2)
            route = getattr(request.scope.get("route"), "path", "unmatched")
            HTTP_REQUEST_DURATION.labels(request.method, route, str(status_code)).observe(elapsed)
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


def _rate_limit_key(request: Request) -> str:
    # Every request arrives from the BFF, so its IP cannot tell users apart.
    try:
        tenant_id = uuid.UUID(request.headers.get("X-Tenant-ID", ""))
        actor_id = uuid.UUID(request.headers.get("X-Actor-ID", ""))
    except ValueError:
        return f"ip:{request.client.host if request.client else 'unknown'}"
    return f"actor:{tenant_id}:{actor_id}"


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Bounded in-memory sliding-window rate limiter keyed by tenant and actor, else client IP."""

    def __init__(self, app: ASGIApp, rpm: int | None = None, max_keys: int = 10_000) -> None:
        super().__init__(app)
        self.rpm = rpm if rpm is not None else settings.rate_limit_rpm
        self.max_keys = max_keys
        self._windows: OrderedDict[str, deque[float]] = OrderedDict()

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        key = _rate_limit_key(request)
        now = time.monotonic()
        cutoff = now - 60.0

        window = self._windows.get(key)
        if window is not None:
            while window and window[0] <= cutoff:
                window.popleft()
            if not window:
                del self._windows[key]
                window = None
            else:
                self._windows.move_to_end(key)
                if len(window) >= self.rpm:
                    return JSONResponse(status_code=429, content={"detail": "Too Many Requests"})

        if window is None:
            if self.rpm <= 0:
                return JSONResponse(status_code=429, content={"detail": "Too Many Requests"})
            while len(self._windows) >= self.max_keys:
                self._windows.popitem(last=False)
            window = deque()
            self._windows[key] = window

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
