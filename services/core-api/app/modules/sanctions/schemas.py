from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, StringConstraints
from typing import Annotated

ListName = Literal["OFAC_SDN", "UN", "EU"]
SubjectType = Literal["supplier", "partner", "organisation"]
Decision = Literal["CLEARED", "CONFIRMED_MATCH"]
ScreenStatus = Literal["POSSIBLE_MATCH", "NO_MATCH_FOUND", "NEEDS_REVIEW"]
SourceError = Literal["DOWNLOAD_FAILED", "DOWNLOAD_DENIED", "INVALID_FILE", "STORE_FAILED"]


class Match(BaseModel):
    list: ListName
    entry_id: str
    name: str
    score: float
    strength: Literal["STRONG", "WEAK"]


class Screening(BaseModel):
    status: ScreenStatus
    lists_checked: list[ListName]
    list_dates: dict[ListName, datetime]
    stale_lists: list[ListName]
    unavailable_lists: list[ListName]
    matches: list[Match]


class ScreeningRecord(Screening):
    id: UUID
    checked_at: datetime
    screened_name: str
    decision: Decision | None = None
    note: str | None = None
    reviewed_at: datetime | None = None
    reviewed_by: UUID | None = None
    screening_id: UUID | None = None


class ReviewRequest(BaseModel):
    screening_id: UUID
    decision: Decision
    note: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class ListStatus(BaseModel):
    list: ListName
    source_url: str
    last_refresh: datetime | None = None
    last_attempt: datetime | None = None
    rows: int = 0
    status: Literal["CURRENT", "STALE", "NOT_CONNECTED"]
    error: SourceError | Literal["NOT_REFRESHED"] | None = None


class ListStatuses(BaseModel):
    items: list[ListStatus]
