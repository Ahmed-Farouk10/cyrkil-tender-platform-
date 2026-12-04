"""Request and response shapes of signal review. A person confirms or dismisses each early signal, and the decision is kept."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.modules.signals.rules import MAX_NOTE_LENGTH


class SignalReviewRequest(BaseModel):
    signal_source: Literal["WORLD_BANK"]
    signal_id: str = Field(..., min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$")
    status: Literal["CONFIRMED", "DISMISSED"]
    note: str | None = Field(default=None, max_length=MAX_NOTE_LENGTH)


class SignalReviewItem(BaseModel):
    signal_source: str
    signal_id: str
    status: str
    note: str | None
    reviewed_by: UUID
    reviewed_by_name: str | None
    reviewed_at: datetime


class SignalReviewsResponse(BaseModel):
    items: list[SignalReviewItem]
