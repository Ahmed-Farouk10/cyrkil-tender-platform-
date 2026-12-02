"""HTTP router: thin layer over the analytics service (no SQL or business logic here)."""

from typing import Any

from fastapi import APIRouter

from app import service
from app.engine import get_cursor

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/demand")
def demand() -> dict[str, Any]:
    """Demand by buyer/country/season/code; requested vs proven-awarded quantities kept separate."""
    with get_cursor() as cur:
        return service.get_demand(cur)


@router.get("/awards")
def awards() -> dict[str, Any]:
    """Award register and competitor analysis with official reasons vs analytical inference."""
    with get_cursor() as cur:
        return service.get_awards(cur)
