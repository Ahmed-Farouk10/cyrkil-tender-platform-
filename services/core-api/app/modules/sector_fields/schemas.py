"""API shapes for figures, review, and the source page."""

from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from app.modules.sector_fields.rules import SectorField

ReviewDecision = Literal["CONFIRMED", "REJECTED"]


class SectorFieldItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    document_version_id: UUID
    field: SectorField
    value: Decimal
    unit: str
    page: int
    verbatim_quote: str
    status: Literal["NEEDS_REVIEW", "CONFIRMED", "REJECTED"]
    confirmed_by: UUID | None
    confirmed_at: datetime | None


class SectorFieldsResponse(BaseModel):
    fields: list[SectorFieldItem]


class SectorFieldReview(BaseModel):
    status: ReviewDecision


class SectorFieldSource(BaseModel):
    document_name: str
    page: int
    text: str
