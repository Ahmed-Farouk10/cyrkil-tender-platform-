"""Request and response shapes of supplier qualification files and consortium coverage."""

from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

SupplierType = Literal["FACTORY", "TRADER", "AGENT"]
FactStatus = Literal["VERIFIED", "TO_CONFIRM"]


class UpdateQualificationRequest(BaseModel):
    """The supplier's role and the status of each fact it is qualified on. Every fact states its status explicitly."""

    supplier_type: SupplierType | None
    capacity_status: FactStatus
    quantity_status: FactStatus
    lead_time_status: FactStatus


class AddDocumentRequest(BaseModel):
    doc_type: str = Field(min_length=1, max_length=120)
    issuer: str = Field(min_length=1, max_length=200)
    issued_on: date
    expires_on: date
    factory_scope: str = Field(min_length=1, max_length=200)
    product_scope: str = Field(min_length=1, max_length=200)
    verified: bool = False

    @model_validator(mode="after")
    def _ordered_dates(self) -> "AddDocumentRequest":
        if self.expires_on < self.issued_on:
            raise ValueError("expires_on must not be before issued_on")
        return self


class DocumentItem(BaseModel):
    id: UUID
    doc_type: str
    issuer: str
    issued_on: date
    expires_on: date
    factory_scope: str
    product_scope: str
    verified: bool
    verified_at: datetime | None
    expired: bool


class QualificationFile(BaseModel):
    supplier_id: UUID
    legal_name: str
    supplier_type: SupplierType | None
    documents_status: FactStatus
    capacity_status: FactStatus
    quantity_status: FactStatus
    lead_time_status: FactStatus
    documents: list[DocumentItem]


class CoverageRequirement(BaseModel):
    item: str
    certificates: list[str]
    covered_by: list[str]
    missing: bool


class ConsortiumCoverageResponse(BaseModel):
    tender_id: UUID
    partners: list[str]
    requirements: list[CoverageRequirement]
    missing_count: int
