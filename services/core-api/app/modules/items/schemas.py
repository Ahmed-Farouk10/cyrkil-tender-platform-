"""Item inputs shared by live import, addendum ingest and document breakdown."""

from decimal import ROUND_HALF_UP, Decimal
from typing import Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, Field

from app.db.models import BoqItem

DECIMAL_PATTERN = r"^\d{1,14}(\.\d+)?$"
MAX_ITEMS = 500


def to_quantity(value: str | None) -> Decimal | None:
    return Decimal(value).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP) if value else None


class OfficialItem(BaseModel):
    """One lot or item exactly as the official source publishes it."""

    item_code: str = Field(..., min_length=1, max_length=64)
    description: str = Field(..., min_length=1, max_length=8000)
    quantity: str | None = Field(default=None, pattern=DECIMAL_PATTERN)
    unit: str | None = Field(default=None, max_length=32)
    cpv_code: str | None = Field(default=None, max_length=32)


class DeliveryPlace(BaseModel):
    country: str | None = Field(default=None, max_length=8)
    city: str | None = Field(default=None, max_length=200)
    postal_code: str | None = Field(default=None, max_length=32)
    nuts: str | None = Field(default=None, max_length=16)


class Citation(BaseModel):
    document_version_id: UUID
    page: int = Field(..., ge=1)
    clause_ref: str = Field(..., min_length=1, max_length=64)
    verbatim_quote: str = Field(..., min_length=1, max_length=2000)


class CitedField(BaseModel):
    """An extracted value; VERIFIED means its quote was found in the document, not that a person agreed."""

    value: str = Field(..., min_length=1, max_length=4000)
    citation: Citation | None = None
    verification_status: Literal["VERIFIED", "NEEDS_REVIEW"] = "NEEDS_REVIEW"


def official_item_row(tenant_id: UUID, version_id: UUID, item: OfficialItem) -> BoqItem:
    return BoqItem(
        id=uuid4(),
        tenant_id=tenant_id,
        tender_version_id=version_id,
        item_code=item.item_code,
        description=item.description,
        quantity=to_quantity(item.quantity),
        unit_of_measure=item.unit,
        cpv_code=item.cpv_code,
        required_certs_json=[],
        match_status="NEEDS_REVIEW",
        source="OFFICIAL_NOTICE",
        verification_status="NEEDS_REVIEW",
        details_json={},
    )


def placeholder_item_row(
    tenant_id: UUID, version_id: UUID, title: str, hs_code: str | None = None, cpv_code: str | None = None
) -> BoqItem:
    """Stand-in for a source that publishes no items: no quantity or unit is made up."""
    return BoqItem(
        id=uuid4(),
        tenant_id=tenant_id,
        tender_version_id=version_id,
        item_code="LOT-1",
        description=title[:300],
        hs_code=hs_code,
        # The HS code of an import is the AI proposal the import carries; the notice publishes none.
        hs_source="AI_SUGGESTED" if hs_code else "UNKNOWN",
        cpv_code=cpv_code,
        required_certs_json=[],
        match_status="NEEDS_REVIEW",
        source="PLACEHOLDER",
        verification_status="NEEDS_REVIEW",
        details_json={},
    )
