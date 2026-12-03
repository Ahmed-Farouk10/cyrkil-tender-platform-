"""Request and response models for private tenders entered by hand. They have no official source."""

from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.modules.tenders.sectors import SECTORS

MAX_PRIVATE_ITEMS = 200


class PrivateItemInput(BaseModel):
    """One line of a tender entered by hand. Quantity and unit are only stored as the person typed them."""

    description: str = Field(min_length=1, max_length=500)
    quantity: Decimal | None = Field(default=None, max_digits=18, decimal_places=4)
    unit: str | None = Field(default=None, max_length=32)

    @field_validator("description")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("description must not be blank")
        return stripped

    @field_validator("quantity")
    @classmethod
    def _positive(cls, value: Decimal | None) -> Decimal | None:
        if value is not None and value <= 0:
            raise ValueError("quantity must be greater than zero")
        return value

    @field_validator("unit")
    @classmethod
    def _unit_blank_is_none(cls, value: str | None) -> str | None:
        stripped = value.strip() if value is not None else None
        return stripped or None


class CreatePrivateTenderRequest(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    buyer_name: str = Field(min_length=1, max_length=200)
    buyer_country: str = Field(pattern=r"^[A-Z]{2}$")
    sector_code: str = Field(min_length=1, max_length=40)
    closing_at_utc: datetime | None = None
    # A date alone arrives as end of day with closing_time_published false; a time always comes with its IANA zone.
    closing_time_published: bool = False
    buyer_timezone: str | None = None
    items: list[PrivateItemInput] = Field(default_factory=list, max_length=MAX_PRIVATE_ITEMS)

    @field_validator("buyer_timezone")
    @classmethod
    def _known_zone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("unknown IANA timezone") from exc
        return value

    @model_validator(mode="after")
    def _deadline_flags(self) -> "CreatePrivateTenderRequest":
        if self.closing_at_utc is None and (self.closing_time_published or self.buyer_timezone):
            raise ValueError("a time or timezone needs a closing date")
        if self.closing_time_published and not self.buyer_timezone:
            raise ValueError("a published closing time needs its timezone")
        return self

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
