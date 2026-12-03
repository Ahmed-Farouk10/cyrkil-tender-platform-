"""Request and response models for private tenders entered by hand. They have no official source."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.modules.tenders.sectors import SECTORS


class CreatePrivateTenderRequest(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    buyer_name: str = Field(min_length=1, max_length=200)
    buyer_country: str = Field(pattern=r"^[A-Z]{2}$")
    sector_code: str = Field(min_length=1, max_length=40)
    closing_at_utc: datetime | None = None

    @field_validator("title", "buyer_name")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("must not be blank")
        return stripped

    @field_validator("sector_code")
    @classmethod
    def _known_sector(cls, value: str) -> str:
        if value not in SECTORS:
            raise ValueError("unknown sector")
        return value


class PrivateTenderItem(BaseModel):
    tender_id: UUID
    external_ref: str
    title: str
    source_portal: str
    status: str
    created_at: datetime
