"""SQLAlchemy 2.0 ORM models for CYRKIL Tenders."""

from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    CHAR,
    Boolean,
    CheckConstraint,
    Computed,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, TSVECTOR
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    """Declarative base for all CYRKIL Tenders tables."""


class Tenant(Base):
    __tablename__ = "tenants"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    default_timezone: Mapped[str] = mapped_column(Text, nullable=False, default="Europe/Paris")
    home_country: Mapped[str] = mapped_column(Text, nullable=False, default="FR")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class User(Base):
    __tablename__ = "users"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    username: Mapped[str | None] = mapped_column(Text, nullable=True)
    password_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    full_name: Mapped[str] = mapped_column(Text, nullable=False)
    email: Mapped[str] = mapped_column(Text, nullable=False)
    role: Mapped[str] = mapped_column(Text, nullable=False)
    # Bumped to end every session of this user at once (revocation).
    session_version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")


class Buyer(Base):
    __tablename__ = "buyers"
    __table_args__ = (UniqueConstraint("tenant_id", "canonical_buyer_id", name="uq_buyers_tenant_canonical"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    canonical_buyer_id: Mapped[str] = mapped_column(Text, nullable=False)
    legal_name: Mapped[str] = mapped_column(Text, nullable=False)
    vat_or_siret: Mapped[str | None] = mapped_column(Text, nullable=True)
    country_code: Mapped[str] = mapped_column(Text, nullable=False)


class Tender(Base):
    __tablename__ = "tenders"
    __table_args__ = (UniqueConstraint("tenant_id", "external_ref", name="uq_tenders_tenant_external_ref"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    buyer_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("buyers.id"), nullable=True)
    external_ref: Mapped[str] = mapped_column(Text, nullable=False)
    source_portal: Mapped[str] = mapped_column(Text, nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    buyer_name: Mapped[str] = mapped_column(Text, nullable=False)
    buyer_country: Mapped[str] = mapped_column(Text, nullable=False)
    sector_code: Mapped[str] = mapped_column(Text, nullable=False)
    current_version_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="DRAFT")
    is_simulated_seed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    seed_badge: Mapped[str | None] = mapped_column(Text, nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    notice_status: Mapped[str] = mapped_column(Text, nullable=False, default="OPEN", server_default="OPEN")
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_refresh_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Set while the tender is removed from the workspace list; its records are kept.
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    archived_by: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    # Days before each deadline at which a reminder is queued (user-chosen, 1..90, sorted desc).
    reminder_lead_days: Mapped[list[int]] = mapped_column(
        ARRAY(Integer), nullable=False, default=lambda: [7, 1], server_default=text("'{7,1}'::integer[]")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    buyer: Mapped["Buyer | None"] = relationship("Buyer", foreign_keys=[buyer_id])
    versions: Mapped[list["TenderVersion"]] = relationship("TenderVersion", back_populates="tender")


class TenderVersion(Base):
    __tablename__ = "tender_versions"
    __table_args__ = (UniqueConstraint("tender_id", "version_number", name="uq_tender_versions_num"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    change_type: Mapped[str] = mapped_column(Text, nullable=False)
    closing_at_utc: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    buyer_timezone: Mapped[str | None] = mapped_column(Text, nullable=True)
    closing_time_published: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    timezone_published: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    enquiry_deadline_utc: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    bid_validity_days: Mapped[int] = mapped_column(Integer, nullable=False, default=120)
    deadline_status: Mapped[str] = mapped_column(Text, nullable=False, default="ACTIVE")
    # Null only for a private tender entered by hand: it has no official source.
    official_source_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Places of performance as the official source publishes them; null when it publishes none.
    delivery_place: Mapped[list[Any] | None] = mapped_column(JSONB(none_as_null=True), nullable=True)

    tender: Mapped["Tender"] = relationship("Tender", back_populates="versions")
    clauses: Mapped[list["TenderClause"]] = relationship("TenderClause", back_populates="tender_version")


class TenderDocument(Base):
    __tablename__ = "tender_documents"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_version_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("tender_versions.id"), nullable=False
    )
    filename: Mapped[str] = mapped_column(Text, nullable=False)
    doc_kind: Mapped[str] = mapped_column(Text, nullable=False)
    sha256_hash: Mapped[str] = mapped_column(Text, nullable=False)
    is_restricted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    storage_uri: Mapped[str] = mapped_column(Text, nullable=False)
    # Text of a user-uploaded document, pages separated by form feeds; citations are checked against it.
    extracted_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    # TEXT, or OCR when the text was read from a scan or image; everything read from OCR text stays NEEDS_REVIEW.
    text_source: Mapped[str] = mapped_column(Text, nullable=False, default="TEXT", server_default="TEXT")
    # Where the original file is kept (see app/core/document_store.py). Null on rows uploaded before files were kept.
    storage_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    content_type: Mapped[str | None] = mapped_column(Text, nullable=True)
    size_bytes: Mapped[int | None] = mapped_column(Integer, nullable=True)


class TenderClause(Base):
    __tablename__ = "tender_clauses"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_version_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("tender_versions.id"), nullable=False
    )
    clause_ref: Mapped[str] = mapped_column(Text, nullable=False)
    page_number: Mapped[int] = mapped_column(Integer, nullable=False)
    category: Mapped[str] = mapped_column(Text, nullable=False)
    requirement_text: Mapped[str] = mapped_column(Text, nullable=False)
    verbatim_quote: Mapped[str] = mapped_column(Text, nullable=False)
    verification_status: Mapped[str] = mapped_column(Text, nullable=False, default="NEEDS_REVIEW")
    ai_disclosure: Mapped[str] = mapped_column(Text, nullable=False, default="AI SYSTEM — NOT A HUMAN")
    embedding: Mapped[list[float] | None] = mapped_column(Vector(768), nullable=True)
    search_tsv: Mapped[Any] = mapped_column(
        TSVECTOR,
        Computed(
            "to_tsvector('simple', coalesce(clause_ref, '') || ' ' || coalesce(requirement_text, '') || ' ' || coalesce(verbatim_quote, ''))",
            persisted=True,
        ),
        nullable=True,
    )

    tender_version: Mapped["TenderVersion"] = relationship("TenderVersion", back_populates="clauses")


class BoqItem(Base):
    __tablename__ = "boq_items"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_version_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("tender_versions.id"), nullable=False
    )
    item_code: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    quantity: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    unit_of_measure: Mapped[str | None] = mapped_column(Text, nullable=True)
    hs_code: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Who gave hs_code: OFFICIAL_NOTICE | ENTERED | AI_SUGGESTED | CONFIRMED | UNKNOWN (never guessed). AI_SUGGESTED needs review.
    hs_source: Mapped[str] = mapped_column(Text, nullable=False, default="UNKNOWN", server_default="UNKNOWN")
    cpv_code: Mapped[str | None] = mapped_column(Text, nullable=True)
    unspsc_code: Mapped[str | None] = mapped_column(Text, nullable=True)
    naics_code: Mapped[str | None] = mapped_column(Text, nullable=True)
    required_certs_json: Mapped[list[Any]] = mapped_column(JSONB, nullable=False, default=list)
    match_status: Mapped[str] = mapped_column(Text, nullable=False, default="NEEDS_REVIEW")
    # SEED | OFFICIAL_NOTICE | PLACEHOLDER (the source publishes no items) | DOCUMENT (uploaded)
    source: Mapped[str] = mapped_column(Text, nullable=False, default="SEED", server_default="SEED")
    # VERIFIED only after a person confirmed the item.
    verification_status: Mapped[str] = mapped_column(
        Text, nullable=False, default="NEEDS_REVIEW", server_default="NEEDS_REVIEW"
    )
    # Extracted fields with citations (fields, specifications, certificates) and the HS proposal (hs).
    details_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    document_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("tender_documents.id"), nullable=True
    )
    confirmed_by: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Supplier(Base):
    __tablename__ = "suppliers"
    __table_args__ = (
        CheckConstraint(
            "sanctions_screening_status IN ('NEEDS_REVIEW', 'CLEAR', 'FLAGGED', 'BLOCKED')",
            name="ck_suppliers_sanctions_status",
        ),
        CheckConstraint("supplier_type IN ('FACTORY', 'TRADER', 'AGENT')", name="ck_suppliers_supplier_type"),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    legal_name: Mapped[str] = mapped_column(Text, nullable=False)
    supplier_role: Mapped[str] = mapped_column(Text, nullable=False)
    origin_country: Mapped[str] = mapped_column(Text, nullable=False)
    lei_or_reg_number: Mapped[str | None] = mapped_column(Text, nullable=True)
    sanctions_screening_status: Mapped[str] = mapped_column(
        Text, nullable=False, default="NEEDS_REVIEW", server_default="NEEDS_REVIEW"
    )
    sanctions_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sanctions_source: Mapped[str | None] = mapped_column(Text, nullable=True)
    supplier_type: Mapped[str | None] = mapped_column(Text, nullable=True)
    capacity_status: Mapped[str] = mapped_column(Text, nullable=False, server_default="TO_CONFIRM")
    quantity_status: Mapped[str] = mapped_column(Text, nullable=False, server_default="TO_CONFIRM")
    lead_time_status: Mapped[str] = mapped_column(Text, nullable=False, server_default="TO_CONFIRM")


class SupplierCertificate(Base):
    __tablename__ = "supplier_certificates"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    supplier_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=False)
    cert_code: Mapped[str] = mapped_column(Text, nullable=False)
    cert_scope: Mapped[str] = mapped_column(Text, nullable=False)
    issued_at: Mapped[date] = mapped_column(Date, nullable=False)
    expires_at: Mapped[date] = mapped_column(Date, nullable=False)
    verification_status: Mapped[str] = mapped_column(Text, nullable=False, default="VERIFIED")


class SupplierEvaluation(Base):
    __tablename__ = "supplier_evaluations"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    boq_item_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("boq_items.id"), nullable=False)
    supplier_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=False)
    tender_version_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("tender_versions.id"), nullable=False
    )
    compliance_status: Mapped[str] = mapped_column(Text, nullable=False)
    gap_reasons_json: Mapped[list[Any]] = mapped_column(JSONB, nullable=False, default=list)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)


class LocalPartner(Base):
    __tablename__ = "local_partners"
    __table_args__ = (
        CheckConstraint(
            "sanctions_screening_status IN ('NEEDS_REVIEW', 'CLEAR', 'FLAGGED', 'BLOCKED')",
            name="ck_local_partners_sanctions_status",
        ),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    legal_name: Mapped[str] = mapped_column(Text, nullable=False)
    country: Mapped[str] = mapped_column(Text, nullable=False)
    lei_or_reg_number: Mapped[str | None] = mapped_column(Text, nullable=True)
    active_registration: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    sanctions_screening_status: Mapped[str] = mapped_column(
        Text, nullable=False, default="NEEDS_REVIEW", server_default="NEEDS_REVIEW"
    )
    sanctions_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sanctions_source: Mapped[str | None] = mapped_column(Text, nullable=True)
    has_required_license: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    tax_clearance_expires_at: Mapped[date] = mapped_column(Date, nullable=False)


class PartnerEvaluation(Base):
    __tablename__ = "partner_evaluations"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    partner_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("local_partners.id"), nullable=False)
    tender_version_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("tender_versions.id"), nullable=False
    )
    eligible: Mapped[bool] = mapped_column(Boolean, nullable=False)
    weighted_score: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    covers_json: Mapped[list[Any]] = mapped_column(JSONB, nullable=False, default=list)
    missing_gaps_json: Mapped[list[Any]] = mapped_column(JSONB, nullable=False, default=list)


class LandedCostQuote(Base):
    __tablename__ = "landed_cost_quotes"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    supplier_evaluation_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("supplier_evaluations.id"), nullable=False
    )
    incoterm: Mapped[str] = mapped_column(Text, nullable=False)
    currency: Mapped[str] = mapped_column(Text, nullable=False, default="EUR")
    pricing_basis: Mapped[str] = mapped_column(Text, nullable=False)
    goods_value: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    freight_cost: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    insurance_cost: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    customs_duty: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    handling_inland_cost: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    bank_guarantee_fee: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False, default=Decimal("0.0000"))
    total_landed_cost: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    transit_days: Mapped[int] = mapped_column(Integer, nullable=False)
    duty_exempt: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)


class BidSection(Base):
    __tablename__ = "bid_sections"
    __table_args__ = (UniqueConstraint("tender_id", "section_key", name="uq_bid_sections_tender_key"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    section_key: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="DRAFT")
    approved_tender_version_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    assigned_reviewer_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    submitted_by_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    missing_items_json: Mapped[list[Any]] = mapped_column(JSONB, nullable=False, default=list)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)


class BidEnquiry(Base):
    __tablename__ = "bid_enquiries"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    clause_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tender_clauses.id"), nullable=False)
    draft_question: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="DRAFT")
    official_reply: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    addendum_version_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("tender_versions.id"), nullable=True
    )
    reply_recorded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ApprovalRecord(Base):
    __tablename__ = "approval_records"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    bid_section_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("bid_sections.id"), nullable=False)
    tender_version_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("tender_versions.id"), nullable=False
    )
    reviewer_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    decision: Mapped[str] = mapped_column(Text, nullable=False)
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AuditLog(Base):
    __tablename__ = "audit_log"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=True)
    actor_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    action: Mapped[str] = mapped_column(Text, nullable=False)
    entity_type: Mapped[str] = mapped_column(Text, nullable=False)
    entity_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    prev_hash: Mapped[str] = mapped_column(Text, nullable=False)
    record_hash: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class OutboxEvent(Base):
    __tablename__ = "outbox_events"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=True)
    event_type: Mapped[str] = mapped_column(Text, nullable=False)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="PENDING")
    scheduled_for_utc: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class BidInputExtraction(Base):
    """AI-proposed bid inputs of one tender version, after verification. Append-only; items are confirmed in the audit log."""

    __tablename__ = "bid_input_extractions"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    tender_version_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("tender_versions.id"), nullable=False
    )
    provider: Mapped[str] = mapped_column(Text, nullable=False)
    kept_count: Mapped[int] = mapped_column(Integer, nullable=False)
    dropped_count: Mapped[int] = mapped_column(Integer, nullable=False)
    result_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    created_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class MarketAwardRecord(Base):
    """Award register. Rows without tender_id are public seed data; linked rows are tenant data (RLS)."""

    __tablename__ = "market_award_records"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tender_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=True)
    notice_ref: Mapped[str] = mapped_column(Text, nullable=False)
    buyer_name: Mapped[str] = mapped_column(Text, nullable=False)
    buyer_country: Mapped[str] = mapped_column(CHAR(2), nullable=False)
    cpv_code: Mapped[str] = mapped_column(Text, nullable=False)
    hs_code: Mapped[str | None] = mapped_column(Text, nullable=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    notice_published_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    awarded_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    quantity_requested: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    quantity_unit: Mapped[str] = mapped_column(Text, nullable=False, server_default="UNIT")
    quantity_awarded: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    award_status: Mapped[str] = mapped_column(Text, nullable=False)
    winner_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    winner_country: Mapped[str | None] = mapped_column(CHAR(2), nullable=True)
    awarded_value: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    currency: Mapped[str | None] = mapped_column(CHAR(3), nullable=True)
    bidders_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    official_award_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    official_exclusion_reasons: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_simulated_seed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    seed_badge: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_dataset: Mapped[str] = mapped_column(Text, nullable=False)


class HsTariffCatalog(Base):
    __tablename__ = "hs_tariff_catalog"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    hs_code: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    default_cpv: Mapped[str | None] = mapped_column(Text, nullable=True)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(768), nullable=True)


class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"
    __table_args__ = (
        UniqueConstraint("tenant_id", "idempotency_key", "endpoint", name="uq_idempotency_tenant_key_ep"),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(Text, nullable=False)
    endpoint: Mapped[str] = mapped_column(Text, nullable=False)
    request_hash: Mapped[str] = mapped_column(Text, nullable=False)
    response_status: Mapped[int] = mapped_column(Integer, nullable=False)
    response_body_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class SavedSearch(Base):
    __tablename__ = "saved_searches"
    __table_args__ = (CheckConstraint("char_length(name) BETWEEN 1 AND 120", name="ck_saved_searches_name_length"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    query_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    created_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_match_count: Mapped[int | None] = mapped_column(Integer, nullable=True)


class SavedSearchHit(Base):
    """An open notice a saved search has matched; first_seen_at is when it was first recorded."""

    __tablename__ = "saved_search_hits"
    __table_args__ = (UniqueConstraint("saved_search_id", "portal", "external_ref", name="uq_saved_search_hit"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    saved_search_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("saved_searches.id", ondelete="CASCADE"), nullable=False
    )
    portal: Mapped[str] = mapped_column(Text, nullable=False)
    external_ref: Mapped[str] = mapped_column(Text, nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SupplierDocument(Base):
    """One document of a supplier's reusable qualification file, valid only for the factory and product it names."""

    __tablename__ = "supplier_documents"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    supplier_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=False)
    doc_type: Mapped[str] = mapped_column(Text, nullable=False)
    issuer: Mapped[str] = mapped_column(Text, nullable=False)
    issued_on: Mapped[date] = mapped_column(Date, nullable=False)
    expires_on: Mapped[date] = mapped_column(Date, nullable=False)
    factory_scope: Mapped[str] = mapped_column(Text, nullable=False)
    product_scope: Mapped[str] = mapped_column(Text, nullable=False)
    verified_by: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class BidDecision(Base):
    """One bid or no-bid decision. Append-only: the latest row for a tender is the decision in force."""

    __tablename__ = "bid_decisions"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    decision: Mapped[str] = mapped_column(Text, nullable=False)
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    decided_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # The supplier the person chose with a BID; null on NO_BID and on decisions recorded before it existed.
    supplier_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=True)


class Rfq(Base):
    """A request for quotation prepared for one supplier on one tender. Recording it never sends anything."""

    __tablename__ = "rfqs"
    __table_args__ = (UniqueConstraint("tender_id", "supplier_id", name="uq_rfqs_tender_supplier"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    supplier_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=False)
    created_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SupplierQuote(Base):
    __tablename__ = "supplier_quotes"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    rfq_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("rfqs.id", ondelete="CASCADE"), nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    currency: Mapped[str] = mapped_column(Text, nullable=False)
    incoterm: Mapped[str] = mapped_column(Text, nullable=False)
    valid_until: Mapped[date] = mapped_column(Date, nullable=False)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # ESTIMATE unless the supplier's written quote was checked; quote_ref names that quote.
    basis: Mapped[str] = mapped_column(Text, nullable=False, default="ESTIMATE", server_default="ESTIMATE")
    quote_ref: Mapped[str | None] = mapped_column(Text, nullable=True)


class SupplyOption(Base):
    """A way to supply the tender's goods. ESTIMATE until a quote or carrier confirms the figures."""

    __tablename__ = "supply_options"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    label: Mapped[str] = mapped_column(Text, nullable=False)
    origin_country: Mapped[str] = mapped_column(Text, nullable=False)
    currency: Mapped[str] = mapped_column(Text, nullable=False)
    basis: Mapped[str] = mapped_column(Text, nullable=False)
    ship_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    transit_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    arrival_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    quote_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    # How the goods are treated at customs, as a person read it. UNKNOWN until recorded.
    customs_treatment: Mapped[str] = mapped_column(Text, nullable=False, default="UNKNOWN", server_default="UNKNOWN")
    treatment_source: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SupplyCostLine(Base):
    __tablename__ = "supply_cost_lines"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    option_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("supply_options.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    # ENTERED, or QUOTE when the option rests on a confirmed supplier quote. TARIFF_SOURCE is reserved.
    source: Mapped[str] = mapped_column(Text, nullable=False, default="ENTERED", server_default="ENTERED")


class OriginEligibility(Base):
    """Whether goods from one country are eligible for this tender, with the note the person took it from."""

    __tablename__ = "origin_eligibility"
    __table_args__ = (UniqueConstraint("tender_id", "country", name="uq_origin_eligibility_country"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    country: Mapped[str] = mapped_column(Text, nullable=False)
    eligible: Mapped[bool] = mapped_column(Boolean, nullable=False)
    source_note: Mapped[str] = mapped_column(Text, nullable=False)
    recorded_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SupplyRouteLeg(Base):
    """One leg of an option's route, in order. Entered by a person; the whole route is replaced at once."""

    __tablename__ = "supply_route_legs"
    __table_args__ = (UniqueConstraint("option_id", "seq", name="uq_supply_route_legs_seq"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    option_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("supply_options.id", ondelete="CASCADE"), nullable=False
    )
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    from_point: Mapped[str] = mapped_column(Text, nullable=False)
    to_point: Mapped[str] = mapped_column(Text, nullable=False)
    mode: Mapped[str] = mapped_column(Text, nullable=False)
    transit_days: Mapped[int] = mapped_column(Integer, nullable=False)
    clearance_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    storage_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    distance_km: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)


class TenderRequirement(Base):
    """One item of the tender's requirements checklist, with the official page it was checked against."""

    __tablename__ = "tender_requirements"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    label: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="OPEN")
    official_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_checked_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    created_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class DocumentVersion(Base):
    """One recorded version of a tender document. Versions are kept; making one current never deletes another."""

    __tablename__ = "document_versions"
    __table_args__ = (UniqueConstraint("tender_id", "document_name", "version_number", name="uq_document_versions_number"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    document_name: Mapped[str] = mapped_column(Text, nullable=False)
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(Text, nullable=False)
    source: Mapped[str] = mapped_column(Text, nullable=False)
    change_note: Mapped[str] = mapped_column(Text, nullable=False)
    extracted_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    text_source: Mapped[str] = mapped_column(Text, nullable=False, default="TEXT", server_default="TEXT")
    # The uploaded file this version was recorded from, when it came from an upload.
    tender_document_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("tender_documents.id"), nullable=True
    )
    is_current: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    recorded_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class DocumentChunk(Base):
    """A passage of an uploaded tender document: text, page, nearest clause reference, embedding and full text."""

    __tablename__ = "document_chunks"
    __table_args__ = (UniqueConstraint("document_id", "chunk_index", name="uq_document_chunks_index"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_version_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("tender_versions.id"), nullable=False
    )
    document_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tender_documents.id"), nullable=False)
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    page: Mapped[int] = mapped_column(Integer, nullable=False)
    clause_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    # Null when the embedding failed: the chunk is still found by its full text.
    embedding: Mapped[list[float] | None] = mapped_column(Vector(768), nullable=True)
    search_tsv: Mapped[Any] = mapped_column(
        TSVECTOR, Computed("to_tsvector('simple', text)", persisted=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class BidGuarantee(Base):
    """A guarantee the tender requires (bid bond, performance, advance payment), with what the person has received."""

    __tablename__ = "bid_guarantees"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    currency: Mapped[str | None] = mapped_column(Text, nullable=True)
    issuer: Mapped[str | None] = mapped_column(Text, nullable=True)
    expires_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    clause_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tender_clauses.id"), nullable=True)
    recorded_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class BidPackageFile(Base):
    """One file of the submission package, in its envelope and position, with its format and signature status."""

    __tablename__ = "bid_package_files"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    envelope: Mapped[str] = mapped_column(Text, nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    file_name: Mapped[str] = mapped_column(Text, nullable=False)
    file_format: Mapped[str] = mapped_column(Text, nullable=False)
    needs_signature: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    signed_by: Mapped[str | None] = mapped_column(Text, nullable=True)
    signed_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    recorded_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class BidPackageRule(Base):
    """The package rules of one tender, entered by a person from the tender documents. One row per tender, upserted."""

    __tablename__ = "bid_package_rules"
    __table_args__ = (UniqueConstraint("tender_id", name="uq_bid_package_rules_tender"),)

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    allowed_formats: Mapped[list[str] | None] = mapped_column(ARRAY(Text), nullable=True)
    required_order: Mapped[list[str] | None] = mapped_column(ARRAY(Text), nullable=True)
    source_clause_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tender_clauses.id"), nullable=True)
    entered_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)


class Organisation(Base):
    """A company the file is about: our own, a supplier, a partner, a buyer or a competitor. Linked rows keep their own columns."""

    __tablename__ = "organisations"
    __table_args__ = (
        CheckConstraint("kind IN ('OWN', 'SUPPLIER', 'PARTNER', 'BUYER', 'COMPETITOR')", name="ck_organisations_kind"),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    # Empty for linked organisations: the name is read through the supplier, partner or buyer row.
    display_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    country: Mapped[str | None] = mapped_column(CHAR(2), nullable=True)
    lei: Mapped[str | None] = mapped_column(Text, nullable=True)
    supplier_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=True)
    partner_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("local_partners.id"), nullable=True
    )
    buyer_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("buyers.id"), nullable=True)
    created_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class OrganisationFact(Base):
    """One fact about an organisation, with where it came from. Registry facts are VERIFIED; a person's entry needs a second user."""

    __tablename__ = "organisation_facts"
    __table_args__ = (
        CheckConstraint("status IN ('VERIFIED', 'NEEDS_REVIEW')", name="ck_organisation_facts_status"),
        CheckConstraint("source IN ('GLEIF', 'UPLOAD', 'CYRKIL', 'ENTERED')", name="ck_organisation_facts_source"),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    organisation_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("organisations.id"), nullable=False
    )
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    value: Mapped[str] = mapped_column(Text, nullable=False)
    source: Mapped[str] = mapped_column(Text, nullable=False)
    source_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    checked_on: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    recorded_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    confirmed_by: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class BidOutcome(Base):
    """Won, lost or no award for one tender. Suggested from the award winner, then confirmed by a person. One row per tender."""

    __tablename__ = "bid_outcomes"
    __table_args__ = (
        CheckConstraint("outcome IN ('WON', 'LOST', 'NO_AWARD')", name="ck_bid_outcomes_outcome"),
        UniqueConstraint("tender_id", name="uq_bid_outcomes_tender"),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    outcome: Mapped[str] = mapped_column(Text, nullable=False)
    award_record_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("market_award_records.id"), nullable=True
    )
    suggested: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    confirmed_by: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

class SignalReview(Base):
    """A person's decision on an early signal (for example a World Bank project): confirmed or dismissed, with who and when.

    One row per signal per tenant; a later decision updates it and is audited each time.
    """

    __tablename__ = "signal_reviews"
    __table_args__ = (
        UniqueConstraint("tenant_id", "signal_source", "signal_id", name="uq_signal_reviews_signal"),
        CheckConstraint("status IN ('CONFIRMED', 'DISMISSED')", name="ck_signal_reviews_status"),
        CheckConstraint("signal_source IN ('WORLD_BANK')", name="ck_signal_reviews_source"),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    signal_source: Mapped[str] = mapped_column(Text, nullable=False)
    signal_id: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    reviewed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RoutingRule(Base):
    """Sends a saved search's new matches to one Slack or Teams webhook. The URL lives in the env key, never here."""

    __tablename__ = "routing_rules"
    __table_args__ = (
        CheckConstraint("channel IN ('SLACK', 'TEAMS')", name="ck_routing_rules_channel"),
        CheckConstraint("char_length(label) BETWEEN 1 AND 80", name="ck_routing_rules_label_length"),
        CheckConstraint("webhook_env_key ~ '^ROUTING_WEBHOOK_[A-Z0-9_]{1,50}$'", name="ck_routing_rules_env_key"),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    saved_search_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("saved_searches.id", ondelete="CASCADE"), nullable=False
    )
    channel: Mapped[str] = mapped_column(Text, nullable=False)
    label: Mapped[str] = mapped_column(Text, nullable=False)
    webhook_env_key: Mapped[str] = mapped_column(Text, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    created_by: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ExecBrief(Base):
    """What a person decided about one tender's executive brief. The SWOT and matrix are rebuilt from facts on read."""

    __tablename__ = "exec_briefs"
    __table_args__ = (
        UniqueConstraint("tender_id", name="uq_exec_briefs_tender"),
        CheckConstraint("status IN ('DRAFT', 'APPROVED', 'NEEDS_REAPPROVAL')", name="ck_exec_briefs_status"),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="DRAFT", server_default="DRAFT")
    input_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    approved_by: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    approved_by_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_tender_version_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    approved_pdf_document_version_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("document_versions.id"), nullable=True
    )
    hidden_bullets: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list, server_default="[]")
    added_bullets: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list, server_default="[]")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class SanctionsEntry(Base):
    __tablename__ = "sanctions_entries"

    list_name: Mapped[str] = mapped_column("list", Text, primary_key=True)
    entry_id: Mapped[str] = mapped_column(Text, primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    aliases: Mapped[list[str]] = mapped_column(ARRAY(Text))
    kind: Mapped[str] = mapped_column(Text)
    country: Mapped[str | None] = mapped_column(Text)
    program: Mapped[str] = mapped_column(Text)
    listed_on: Mapped[date | None] = mapped_column(Date)
    source_url: Mapped[str] = mapped_column(Text)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class SanctionsListRun(Base):
    __tablename__ = "sanctions_list_runs"

    list_name: Mapped[str] = mapped_column("list", Text, primary_key=True)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    idempotency_key: Mapped[str] = mapped_column(Text)
    rows: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text)
    error: Mapped[str | None] = mapped_column(Text)


class SanctionsScreening(Base):
    __tablename__ = "sanctions_screenings"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"))
    subject_type: Mapped[str] = mapped_column(Text)
    subject_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True))
    actor_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"))
    result: Mapped[dict[str, Any]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
class TenderSectorField(Base):
    __tablename__ = "tender_sector_fields"

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    tender_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("tenders.id"), nullable=False)
    document_version_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("document_versions.id", ondelete="CASCADE"), nullable=False
    )
    field: Mapped[str] = mapped_column(Text, nullable=False)
    value: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    unit: Mapped[str] = mapped_column(Text, nullable=False)
    page: Mapped[int] = mapped_column(Integer, nullable=False)
    verbatim_quote: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False, server_default="NEEDS_REVIEW")
    confirmed_by: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), ForeignKey("users.id"))
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
