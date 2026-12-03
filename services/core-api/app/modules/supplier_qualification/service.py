"""Supplier qualification files (audited, idempotent) and consortium coverage of a tender's requirements."""

from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import OutboxEvent, Supplier, SupplierDocument
from app.db.rls import set_tenant_context
from app.modules.analytics.rules import item_key
from app.modules.audit.service import AuditService
from app.modules.governance.repository import GovernanceRepository
from app.modules.supplier_qualification.repository import QualificationRepository
from app.modules.supplier_qualification.rules import (
    DocumentFacts,
    ItemRequirement,
    consortium_coverage,
    documents_status,
    expiry_alert_times,
    supplier_profile,
)
from app.modules.supplier_qualification.schemas import (
    AddDocumentRequest,
    ConsortiumCoverageResponse,
    CoverageRequirement,
    DocumentItem,
    QualificationFile,
    UpdateQualificationRequest,
)


def _facts(document: SupplierDocument) -> DocumentFacts:
    return DocumentFacts(
        doc_type=document.doc_type,
        issued_on=document.issued_on,
        expires_on=document.expires_on,
        factory_scope=document.factory_scope,
        product_scope=document.product_scope,
        verified=document.verified_at is not None,
    )


def _document_item(document: SupplierDocument, today: date) -> DocumentItem:
    return DocumentItem(
        id=document.id,
        doc_type=document.doc_type,
        issuer=document.issuer,
        issued_on=document.issued_on,
        expires_on=document.expires_on,
        factory_scope=document.factory_scope,
        product_scope=document.product_scope,
        verified=document.verified_at is not None,
        verified_at=document.verified_at,
        expired=document.expires_on < today,
    )


def _file(supplier: Supplier, documents: list[SupplierDocument], today: date) -> QualificationFile:
    return QualificationFile(
        supplier_id=supplier.id,
        legal_name=supplier.legal_name,
        supplier_type=supplier.supplier_type,
        documents_status=documents_status((_facts(d) for d in documents), today),
        capacity_status=supplier.capacity_status,
        quantity_status=supplier.quantity_status,
        lead_time_status=supplier.lead_time_status,
        documents=[_document_item(d, today) for d in documents],
    )


class QualificationService:
    def __init__(
        self,
        repository: QualificationRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
    ) -> None:
        self._repository = repository or QualificationRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()

    async def get_file(self, session: AsyncSession, tenant_id: UUID, supplier_id: UUID) -> QualificationFile:
        await set_tenant_context(session, tenant_id)
        supplier = await self._require_supplier(session, tenant_id, supplier_id)
        documents = await self._repository.list_documents(session, tenant_id, [supplier.id])
        return _file(supplier, documents, datetime.now(UTC).date())

    async def update_facts(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        supplier_id: UUID,
        idempotency_key: str,
        payload: UpdateQualificationRequest,
    ) -> QualificationFile:
        endpoint = f"PUT:/api/v1/suppliers/{supplier_id}/qualification"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return QualificationFile.model_validate(cached)

        supplier = await self._require_supplier(session, tenant_id, supplier_id)
        supplier.supplier_type = payload.supplier_type
        supplier.capacity_status = payload.capacity_status
        supplier.quantity_status = payload.quantity_status
        supplier.lead_time_status = payload.lead_time_status
        await self._record_change(session, tenant_id, actor_id, supplier.id, "SUPPLIER_QUALIFICATION_UPDATED", body)
        documents = await self._repository.list_documents(session, tenant_id, [supplier.id])
        result = _file(supplier, documents, datetime.now(UTC).date())
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def add_document(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        supplier_id: UUID,
        idempotency_key: str,
        payload: AddDocumentRequest,
    ) -> DocumentItem:
        endpoint = f"POST:/api/v1/suppliers/{supplier_id}/documents"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return DocumentItem.model_validate(cached)

        supplier = await self._require_supplier(session, tenant_id, supplier_id)
        now = datetime.now(UTC)
        values: dict[str, Any] = {
            "doc_type": payload.doc_type.strip(),
            "issuer": payload.issuer.strip(),
            "issued_on": payload.issued_on,
            "expires_on": payload.expires_on,
            "factory_scope": payload.factory_scope.strip(),
            "product_scope": payload.product_scope.strip(),
            "verified_by": actor_id if payload.verified else None,
            "verified_at": now if payload.verified else None,
        }
        document = await self._repository.add_document(session, tenant_id, supplier.id, values)
        self._schedule_expiry_alerts(session, tenant_id, supplier.id, document, now)
        await self._record_change(
            session, tenant_id, actor_id, supplier.id, "SUPPLIER_DOCUMENT_ADDED", {"document_id": str(document.id)}
        )
        result = _document_item(document, now.date())
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def consortium(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, supplier_ids: list[UUID]
    ) -> ConsortiumCoverageResponse:
        await set_tenant_context(session, tenant_id)
        if await self._repository.get_tender(session, tenant_id, tender_id) is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        suppliers = await self._repository.get_suppliers(session, tenant_id, supplier_ids)
        if len(suppliers) != len(set(supplier_ids)):
            raise HTTPException(status_code=404, detail="Supplier not found.")
        documents = await self._repository.list_documents(session, tenant_id, supplier_ids)
        today = datetime.now(UTC).date()
        profiles = [
            supplier_profile(str(s.id), s.legal_name, [_facts(d) for d in documents if d.supplier_id == s.id], today)
            for s in suppliers
        ]
        items = await self._repository.list_requirement_items(session, tenant_id, tender_id)
        requirements = [
            ItemRequirement(
                item=item_key(i.hs_code, i.cpv_code, i.description),
                certificates=tuple(str(code) for code in i.required_certs_json),
            )
            for i in items
        ]
        rows = [
            CoverageRequirement(
                item=coverage.item,
                certificates=list(requirement.certificates),
                covered_by=list(coverage.covered_by),
                missing=coverage.missing,
            )
            for coverage, requirement in zip(consortium_coverage(requirements, profiles), requirements, strict=True)
        ]
        return ConsortiumCoverageResponse(
            tender_id=tender_id,
            partners=sorted(s.legal_name for s in suppliers),
            requirements=rows,
            missing_count=sum(1 for row in rows if row.missing),
        )

    def _schedule_expiry_alerts(
        self, session: AsyncSession, tenant_id: UUID, supplier_id: UUID, document: SupplierDocument, now: datetime
    ) -> None:
        for days, at in expiry_alert_times(document.expires_on, now):
            session.add(
                OutboxEvent(
                    id=uuid4(),
                    tenant_id=tenant_id,
                    tender_id=None,
                    event_type="SUPPLIER_DOCUMENT_EXPIRY",
                    payload_json={
                        "supplier_id": str(supplier_id),
                        "document_id": str(document.id),
                        "doc_type": document.doc_type,
                        "threshold_days": days,
                        "expires_on": document.expires_on.isoformat(),
                    },
                    status="PENDING",
                    scheduled_for_utc=at,
                )
            )

    async def _require_supplier(self, session: AsyncSession, tenant_id: UUID, supplier_id: UUID) -> Supplier:
        supplier = await self._repository.get_supplier(session, tenant_id, supplier_id)
        if supplier is None:
            raise HTTPException(status_code=404, detail="Supplier not found.")
        return supplier

    async def _authorize(self, session: AsyncSession, tenant_id: UUID, actor_id: UUID) -> None:
        # Checked before a replay: cached responses are not keyed by actor.
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})

    async def _cached(
        self, session: AsyncSession, tenant_id: UUID, idempotency_key: str, endpoint: str, request_hash: str
    ) -> dict[str, Any] | None:
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        return cached["body"] if cached is not None else None

    async def _save_response(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        idempotency_key: str,
        endpoint: str,
        request_hash: str,
        body: dict[str, Any],
    ) -> None:
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=body,
        )

    async def _record_change(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        supplier_id: UUID,
        event_type: str,
        payload: dict[str, Any],
    ) -> None:
        details = {"supplier_id": str(supplier_id), **payload}
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=None,
                event_type=event_type,
                payload_json=details,
                status="PENDING",
            )
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=None,
            actor_id=actor_id,
            action=event_type,
            entity_type="supplier",
            entity_id=supplier_id,
            payload=details,
        )
