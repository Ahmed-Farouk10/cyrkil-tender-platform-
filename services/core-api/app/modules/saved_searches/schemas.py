"""Request and response shapes of saved searches and of the scheduled matcher."""

import re
from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.modules.tenders.sectors import SECTORS

MAX_NOTICES_PER_RUN = 50
_ISO_COUNTRY = re.compile(r"[A-Z]{2}")


class SavedSearchQuery(BaseModel):
    """The live-portal search a saved search repeats: keywords, countries (empty: all) and one sector."""

    q: str = Field(min_length=1, max_length=200)
    countries: list[str] = Field(default_factory=list, max_length=10)
    sector: str | None = Field(default=None, max_length=64)

    @field_validator("q")
    @classmethod
    def _non_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("the search text must not be blank")
        return stripped

    @field_validator("countries")
    @classmethod
    def _iso_countries(cls, countries: list[str]) -> list[str]:
        if any(not _ISO_COUNTRY.fullmatch(code) for code in countries):
            raise ValueError("countries must be ISO 3166-1 alpha-2 codes")
        return list(dict.fromkeys(countries))

    @field_validator("sector")
    @classmethod
    def _known_sector(cls, sector: str | None) -> str | None:
        if sector is not None and sector not in SECTORS:
            raise ValueError("unknown sector")
        return sector


class CreateSavedSearchRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    query: SavedSearchQuery

    @field_validator("name")
    @classmethod
    def _name_not_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("the name must not be blank")
        return stripped


class SavedSearchItem(BaseModel):
    id: UUID
    name: str
    query: SavedSearchQuery
    created_at: datetime
    last_run_at: datetime | None = None
    last_match_count: int | None = None


class SavedSearchListResponse(BaseModel):
    total: int
    items: list[SavedSearchItem]


class DeleteSavedSearchResponse(BaseModel):
    id: UUID
    deleted: bool = True


class DueSavedSearch(BaseModel):
    id: UUID
    tenant_id: UUID
    name: str
    query: SavedSearchQuery


class DueSavedSearchesResponse(BaseModel):
    total: int
    items: list[DueSavedSearch]


class MatchedNotice(BaseModel):
    """One notice the official portal returned for a saved search; deadline is as published, or null."""

    portal: str = Field(min_length=1, max_length=40)
    external_ref: str = Field(min_length=1, max_length=200)
    title: str = Field(min_length=1, max_length=500)
    deadline: str | None = Field(default=None, max_length=64)


class RecordMatchesRequest(BaseModel):
    tenant_id: UUID
    notices: list[MatchedNotice] = Field(max_length=MAX_NOTICES_PER_RUN)


class RecordMatchesResponse(BaseModel):
    saved_search_id: UUID
    open_matches: int
    new_matches: int
