"""Business logic and DTOs for supplier comparison."""

from datetime import date, datetime, timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.suppliers.repository import SupplierRepository

_QUANT_4 = Decimal("0.0001")


def _fmt_decimal(value: Decimal) -> str:
    """Format a Decimal to 4 decimal places using ROUND_HALF_UP."""
    return str(value.quantize(_QUANT_4, rounding=ROUND_HALF_UP))


class SupplierCertificateDTO(BaseModel):
    """Certificate record with deterministic expiry check against bid validity."""

    id: UUID
    cert_code: str
    cert_scope: str
    issued_at: date
    expires_at: date
    verification_status: str
    is_expiring_before_validity_end: bool
    is_verified: bool


class LandedCostQuoteDTO(BaseModel):
    """Exact Decimal landed cost breakdown for a supplier evaluation."""

    id: UUID
    incoterm: str
    currency: str
    pricing_basis: str
    goods_value: str
    freight_cost: str
    insurance_cost: str
    customs_duty: str
    handling_inland_cost: str
    bank_guarantee_fee: str
    total_landed_cost: str
    transit_days: int
    duty_exempt: bool
    version: int


class SupplierComparisonItem(BaseModel):
    """Normalized comparison row for one supplier evaluation on the active tender version."""

    evaluation_id: UUID
    supplier_id: UUID
    boq_item_id: UUID
    boq_item_code: str | None = None
    legal_name: str
    supplier_role: str
    is_direct_factory: bool
    origin_country: str
    lei_or_reg_number: str | None = None
    sanctions_screening_status: str
    sanctions_checked_at: datetime | None = None
    sanctions_source: str | None = None
    compliance_status: str
    gap_reasons: list[str] = Field(default_factory=list)
    certificates: list[SupplierCertificateDTO] = Field(default_factory=list)
    missing_certs: list[str] = Field(default_factory=list)
    expiring_certs: list[str] = Field(default_factory=list)
    landed_cost_quotes: list[LandedCostQuoteDTO] = Field(default_factory=list)


class SupplierComparisonResponse(BaseModel):
    """Response envelope for supplier comparison."""

    tender_id: UUID
    tender_version_id: UUID
    version_number: int
    closing_at_utc: datetime | None = None
    bid_validity_days: int
    validity_end_date: date | None = None
    total_suppliers: int
    items: list[SupplierComparisonItem] = Field(default_factory=list)


class AddSupplierRequest(BaseModel):
    """Request payload for qualifying and adding a supplier to a tender."""

    legal_name: str = Field(..., min_length=2, max_length=200)
    supplier_role: Literal["FACTORY", "TRADER", "AGENT"] = "FACTORY"
    origin_country: str = Field(..., min_length=2, max_length=2)
    lei_or_reg_number: str | None = None
    sanctions_screening_status: Literal["CLEAR", "NEEDS_REVIEW", "FLAGGED", "BLOCKED"] = "NEEDS_REVIEW"
    cert_codes: list[str] = Field(default_factory=list)
    cert_expires_at: date | None = None

    @model_validator(mode="after")
    def _declared_certificates_need_expiry(self) -> "AddSupplierRequest":
        """A declared certificate needs its real expiry date; none is invented."""
        if any(code.strip() for code in self.cert_codes) and self.cert_expires_at is None:
            raise ValueError("cert_expires_at is required when certificates are declared")
        return self


class AddSupplierResponse(BaseModel):
    """Response returned after adding a supplier evaluation to the active tender version."""

    supplier_id: UUID
    evaluation_id: UUID
    compliance_status: str
    gap_reasons: list[str] = Field(default_factory=list)


class SupplierService:
    """Service layer for deterministic supplier compliance and landed-cost comparison."""

    def __init__(
        self,
        repository: SupplierRepository | None = None,
        audit_service: AuditService | None = None,
        idempotency_service: IdempotencyService | None = None,
    ) -> None:
        self._idempotency = idempotency_service or IdempotencyService()
        self._repository = repository or SupplierRepository()
        self._audit = audit_service or AuditService()

    async def compare_suppliers(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> SupplierComparisonResponse:
        """Compare evaluated suppliers for the tender's active version."""
        data = await self._repository.get_supplier_comparison_data(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
        )
        if data is None:
            raise HTTPException(status_code=404, detail="Tender not found.")

        active_version = data["active_version"]
        if active_version is None:
            raise HTTPException(status_code=404, detail="Active tender version not found.")

        validity_end_date: date | None = None
        if active_version.closing_at_utc is not None:
            validity_end_date = active_version.closing_at_utc.date() + timedelta(
                days=active_version.bid_validity_days
            )

        items: list[SupplierComparisonItem] = []
        for evaluation in data["evaluations"]:
            supplier = data["suppliers"].get(evaluation.supplier_id)
            if supplier is None:
                continue

            boq_item = data["boq_items"].get(evaluation.boq_item_id)
            required_certs: list[str] = (
                list(boq_item.required_certs_json) if boq_item and boq_item.required_certs_json else []
            )

            raw_certs = data["certificates_by_supplier"].get(supplier.id, [])
            cert_dtos: list[SupplierCertificateDTO] = []
            expiring_certs: list[str] = []
            valid_cert_codes: set[str] = set()

            for cert in raw_certs:
                is_expiring = (
                    validity_end_date is not None and cert.expires_at < validity_end_date
                )
                is_verified = cert.verification_status == "VERIFIED"
                if is_expiring:
                    expiring_certs.append(cert.cert_code)
                if not is_expiring and is_verified:
                    valid_cert_codes.add(cert.cert_code)

                cert_dtos.append(
                    SupplierCertificateDTO(
                        id=cert.id,
                        cert_code=cert.cert_code,
                        cert_scope=cert.cert_scope,
                        issued_at=cert.issued_at,
                        expires_at=cert.expires_at,
                        verification_status=cert.verification_status,
                        is_expiring_before_validity_end=is_expiring,
                        is_verified=is_verified,
                    )
                )

            present_cert_codes = {cert.cert_code for cert in raw_certs}
            missing_certs = [code for code in required_certs if code not in present_cert_codes]

            raw_quotes = data["quotes_by_eval"].get(evaluation.id, [])
            quote_dtos = [
                LandedCostQuoteDTO(
                    id=q.id,
                    incoterm=q.incoterm,
                    currency=q.currency,
                    pricing_basis=q.pricing_basis,
                    goods_value=_fmt_decimal(q.goods_value),
                    freight_cost=_fmt_decimal(q.freight_cost),
                    insurance_cost=_fmt_decimal(q.insurance_cost),
                    customs_duty=_fmt_decimal(q.customs_duty),
                    handling_inland_cost=_fmt_decimal(q.handling_inland_cost),
                    bank_guarantee_fee=_fmt_decimal(q.bank_guarantee_fee),
                    total_landed_cost=_fmt_decimal(q.total_landed_cost),
                    transit_days=q.transit_days,
                    duty_exempt=q.duty_exempt,
                    version=q.version,
                )
                for q in raw_quotes
            ]

            items.append(
                SupplierComparisonItem(
                    evaluation_id=evaluation.id,
                    supplier_id=supplier.id,
                    boq_item_id=evaluation.boq_item_id,
                    boq_item_code=boq_item.item_code if boq_item else None,
                    legal_name=supplier.legal_name,
                    supplier_role=supplier.supplier_role,
                    is_direct_factory=supplier.supplier_role == "FACTORY",
                    origin_country=supplier.origin_country,
                    lei_or_reg_number=supplier.lei_or_reg_number,
                    sanctions_screening_status=supplier.sanctions_screening_status,
                    sanctions_checked_at=supplier.sanctions_checked_at,
                    sanctions_source=supplier.sanctions_source,
                    compliance_status=evaluation.compliance_status,
                    gap_reasons=[str(r) for r in (evaluation.gap_reasons_json or [])],
                    certificates=cert_dtos,
                    missing_certs=missing_certs,
                    expiring_certs=expiring_certs,
                    landed_cost_quotes=quote_dtos,
                )
            )

        items.sort(key=lambda item: (item.legal_name, str(item.supplier_id)))

        return SupplierComparisonResponse(
            tender_id=tender_id,
            tender_version_id=active_version.id,
            version_number=active_version.version_number,
            closing_at_utc=active_version.closing_at_utc,
            bid_validity_days=active_version.bid_validity_days,
            validity_end_date=validity_end_date,
            total_suppliers=len(items),
            items=items,
        )

    async def add_supplier_evaluation(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        payload: AddSupplierRequest,
    ) -> AddSupplierResponse:
        """Qualify and add a supplier evaluation to the active tender version."""
        created = await self._repository.add_supplier_evaluation(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            legal_name=payload.legal_name.strip(),
            supplier_role=payload.supplier_role,
            origin_country=payload.origin_country.strip().upper(),
            lei_or_reg_number=payload.lei_or_reg_number.strip() if payload.lei_or_reg_number else None,
            sanctions_screening_status=(
                "NEEDS_REVIEW" if payload.sanctions_screening_status == "CLEAR" else payload.sanctions_screening_status
            ),
            cert_codes=payload.cert_codes,
            cert_expires_at=payload.cert_expires_at,
        )
        if created is None:
            raise HTTPException(status_code=404, detail="Tender or active version not found.")

        supplier, evaluation, gap_reasons = created
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action="SUPPLIER_QUALIFIED",
            entity_type="SUPPLIER_EVALUATION",
            entity_id=evaluation.id,
            payload={
                "legal_name": supplier.legal_name,
                "supplier_role": supplier.supplier_role,
                "origin_country": supplier.origin_country,
                "compliance_status": evaluation.compliance_status,
            },
        )
        await session.commit()
        return AddSupplierResponse(
            supplier_id=supplier.id,
            evaluation_id=evaluation.id,
            compliance_status=evaluation.compliance_status,
            gap_reasons=gap_reasons,
        )

    async def add_supplier_evaluation_idempotent(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        tender_id: UUID,
        payload: AddSupplierRequest,
    ) -> AddSupplierResponse:
        """Replay the stored response for a repeated Idempotency-Key (AGENTS.md rule 12)."""
        endpoint = f"POST /api/v1/tenders/{tender_id}/suppliers"
        request_hash = self._idempotency.compute_request_hash({"tender_id": str(tender_id), "payload": payload.model_dump(mode="json")})
        await set_tenant_context(session, tenant_id)
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        if cached is not None:
            return AddSupplierResponse.model_validate(cached["body"])

        result = await self.add_supplier_evaluation(
            session=session,
            tenant_id=tenant_id,
            actor_id=actor_id,
            tender_id=tender_id,
            payload=payload,
        )
        await set_tenant_context(session, tenant_id)
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=201,
            response_body_json=result.model_dump(mode="json"),
        )
        await session.commit()
        return result
