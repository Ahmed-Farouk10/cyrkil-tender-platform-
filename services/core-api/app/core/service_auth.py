"""Service auth: only the BFF (which holds CYRKIL_BFF_SECRET) may call core-api, except the health probes."""

import hmac

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.config import settings

SECRET_HEADER = b"x-cyrkil-bff-secret"
PUBLIC_PATHS = frozenset({"/healthz", "/readyz"})


def _is_production() -> bool:
    return settings.cyrkil_env == "production" or settings.vercel_env == "production"


class BffSecretMiddleware:
    """Pure ASGI (not BaseHTTPMiddleware) so SSE streams pass through untouched."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["path"] in PUBLIC_PATHS:
            await self.app(scope, receive, send)
            return
        expected = settings.cyrkil_bff_secret
        if expected:
            provided = dict(scope["headers"]).get(SECRET_HEADER, b"").decode("latin-1")
            allowed = hmac.compare_digest(provided.encode(), expected.encode())
        else:
            # Local and test configs run without the secret; production always refuses.
            allowed = not _is_production()
        if allowed:
            await self.app(scope, receive, send)
            return
        response = JSONResponse({"detail": {"code": "BFF_SECRET_REQUIRED"}}, status_code=401)
        await response(scope, receive, send)
