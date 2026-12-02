"""Addendum ingestion and version diff module."""

from app.modules.diff.router import router
from app.modules.diff.service import DiffService

__all__ = ["DiffService", "router"]
