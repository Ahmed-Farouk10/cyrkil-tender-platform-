"""Business logic for bid section state machine, optimistic locking, and export gate."""

from datetime import UTC, datetime
import hashlib
import json
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.document_store import DocumentStore, DocumentStoreError, document_store_from_settings
from app.core.idempotency import IdempotencyService
from app.core.metrics import EXPORT_LOCK_BLOCKS, OPTIMISTIC_LOCK_CONFLICTS, ROLE_DENIALS
from app.db.models import ApprovalRecord, OutboxEvent, TenderDocument
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.items.repository import UPLOAD_KIND
from app.modules.governance.repository import GovernanceRepository

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "DRAFT": {"IN_REVIEW", "BLOCKED"},
    "IN_REVIEW": {"APPROVED", "BLOCKED", "DRAFT"},
    "APPROVED": {"NEEDS_REAPPROVAL", "BLOCKED"},
    "NEEDS_REAPPROVAL": {"IN_REVIEW", "APPROVED", "BLOCKED"},
    "BLOCKED": {"DRAFT", "IN_REVIEW"},
}

SIGNATORY_ROLE = "AUTHORIZED_SIGNATORY"
# Who may approve each section besides the signatory; unlisted sections are signatory-only.
SECTION_APPROVER_ROLES: dict[str, str] = {
    "TECHNICAL_OFFER": "TECHNICAL_BID_LEAD",
    "SUPPLIER_SELECTION": "TECHNICAL_BID_LEAD",
    "FINANCIAL_OFFER": "COMMERCIAL_LEAD",
    "ADMINISTRATIVE_FILE": SIGNATORY_ROLE,
}


class BidSectionItem(BaseModel):
    """Serialized bid section with reviewer metadata."""

    id: UUID
    tender_id: UUID
    section_key: str
    status: str
    approved_tender_version_id: UUID | None = None
    assigned_reviewer_id: UUID | None = None
    assigned_reviewer_name: str | None = None
    missing_items_json: list[Any]
    version: int


class BidSectionListResponse(BaseModel):
    """Response envelope for listing tender bid sections."""

    tender_id: UUID
    total: int
    sections: list[BidSectionItem]


class TransitionSectionRequest(BaseModel):
    """Request payload for optimistic-locked bid section status transition."""

    target_status: str
    expected_version: int
    rationale: str
    clear_missing_items: bool = False
    # Uploaded files whose content hash is verified; required to clear missing documents on approval.
    evidence_document_ids: list[UUID] = Field(default_factory=list)


class TransitionSectionResponse(BaseModel):
    """Response returned after a bid section state transition."""

    id: UUID
    tender_id: UUID
    section_key: str
    previous_status: str
    status: str
    version: int
    approved_tender_version_id: UUID | None = None
    tender_status: str


class BidExportRequest(BaseModel):
    """Request payload for bid package export or draft preview."""

    draft_preview: bool = False


class GovernanceService:
    """Service layer enforcing bid governance state machine and export gate."""

    def __init__(
        self,
        repository: GovernanceRepository | None = None,
        audit_service: AuditService | None = None,
        idempotency_service: IdempotencyService | None = None,
        files: DocumentStore | None = None,
    ) -> None:
        self._repository = repository or GovernanceRepository()
        self._audit = audit_service or AuditService()
        self._idempotency = idempotency_service or IdempotencyService()
        self._files = files or document_store_from_settings(settings)

    async def _verified_evidence(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender: Any,
        document_ids: list[UUID],
    ) -> list[dict[str, str]]:
        """Uploaded files of the current version whose stored bytes still hash to the recorded sha256."""
        if not document_ids:
            raise HTTPException(
                status_code=422,
                detail={
                    "code": "EVIDENCE_REQUIRED",
                    "message": "Clearing missing documents needs an uploaded file whose content hash is verified.",
                },
            )
        verified: list[dict[str, str]] = []
        for document_id in document_ids:
            document = await session.get(TenderDocument, document_id)
            if (
                document is None
                or document.tenant_id != tenant_id
                or document.tender_version_id != tender.current_version_id
                or document.doc_kind != UPLOAD_KIND
                or not document.storage_key
            ):
                raise HTTPException(
                    status_code=422,
                    detail={"code": "EVIDENCE_NOT_FOUND", "document_id": str(document_id)},
                )
            try:
                data = await self._files.get(document.storage_key)
            except DocumentStoreError as exc:
                raise HTTPException(status_code=503, detail={"code": "DOCUMENT_STORE_UNAVAILABLE"}) from exc
            if data is None:
                raise HTTPException(
                    status_code=422,
                    detail={"code": "EVIDENCE_NOT_FOUND", "document_id": str(document_id)},
                )
            if hashlib.sha256(data).hexdigest() != document.sha256_hash:
                raise HTTPException(
                    status_code=422,
                    detail={"code": "EVIDENCE_HASH_MISMATCH", "document_id": str(document_id)},
                )
            verified.append({"document_id": str(document.id), "sha256": document.sha256_hash})
        return verified

    async def _require_role(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        required_roles: list[str],
    ) -> None:
        """Reject unless the actor's stored role (never the request header) is permitted."""
        actor_role = await self._repository.get_user_role(session, tenant_id, actor_id)
        if actor_role not in required_roles:
            ROLE_DENIALS.inc()
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "ROLE_NOT_PERMITTED",
                    "required_roles": required_roles,
                    "actor_role": actor_role,
                },
            )

    async def list_bid_sections(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> BidSectionListResponse:
        """Return all bid sections for a tender with assigned reviewer names."""
        rows = await self._repository.list_bid_sections_with_reviewers(
            session, tenant_id, tender_id
        )
        sections = [
            BidSectionItem(
                id=sec.id,
                tender_id=sec.tender_id,
                section_key=sec.section_key,
                status=sec.status,
                approved_tender_version_id=sec.approved_tender_version_id,
                assigned_reviewer_id=sec.assigned_reviewer_id,
                assigned_reviewer_name=reviewer_name,
                missing_items_json=list(sec.missing_items_json),
                version=sec.version,
            )
            for sec, reviewer_name in rows
        ]
        return BidSectionListResponse(
            tender_id=tender_id,
            total=len(sections),
            sections=sections,
        )

    async def transition_section(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        section_id: UUID,
        idempotency_key: str,
        payload: TransitionSectionRequest,
    ) -> tuple[int, dict[str, Any]]:
        """Validate transition, enforce optimistic lock, and persist approval/audit/outbox."""
        await set_tenant_context(session, tenant_id)
        endpoint = f"POST:/api/v1/tenders/{tender_id}/bid-sections/{section_id}/transition"
        request_hash = self._idempotency.compute_request_hash(payload.model_dump(mode="json"))

        tender = await self._repository.get_tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")

        section = await self._repository.get_bid_section(session, tenant_id, tender_id, section_id)
        if section is None:
            raise HTTPException(status_code=404, detail="Bid section not found.")

        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        # Authorize before returning a replay: cached responses are not keyed by actor.
        # A replay is judged on the status it originally left, not on where the section is now.
        from_status = cached["body"]["previous_status"] if cached else section.status
        if payload.target_status == "APPROVED" or from_status in ("APPROVED", "BLOCKED"):
            approver = SECTION_APPROVER_ROLES.get(section.section_key, SIGNATORY_ROLE)
            await self._require_role(
                session, tenant_id, actor_id, list(dict.fromkeys([approver, SIGNATORY_ROLE]))
            )
        # The person who sent a section for review may not approve it, whatever their role.
        if payload.target_status == "APPROVED" and section.submitted_by_id == actor_id:
            raise HTTPException(
                status_code=403,
                detail={"code": "SEGREGATION_OF_DUTIES", "message": "The submitter cannot approve their own section."},
            )
        if cached is not None:
            return cached["status_code"], cached["body"]

        previous_status = section.status
        allowed = ALLOWED_TRANSITIONS.get(previous_status, set())
        if payload.target_status not in allowed:
            raise HTTPException(
                status_code=422,
                detail={
                    "code": "INVALID_STATE_TRANSITION",
                    "from_status": previous_status,
                    "target_status": payload.target_status,
                    "allowed_targets": sorted(allowed),
                },
            )

        # Clearing missing documents on approval needs verified evidence; nothing is cleared on trust.
        evidence: list[dict[str, str]] = []
        if payload.target_status == "APPROVED" and payload.clear_missing_items and section.missing_items_json:
            evidence = await self._verified_evidence(session, tenant_id, tender, payload.evidence_document_ids)

        approved_ver_id = (
            tender.current_version_id if payload.target_status == "APPROVED" else None
        )
        # Only an approval names the reviewer; submitting keeps the assigned one (None = unchanged).
        reviewer_id = actor_id if payload.target_status == "APPROVED" else None
        # Snapshot before the UPDATE, which rewrites the in-memory section.
        read_version = section.version
        acknowledged_items = (
            list(section.missing_items_json or [])
            if payload.target_status == "APPROVED" and payload.clear_missing_items
            else []
        )
        rowcount = await self._repository.atomic_transition_section(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            section_id=section_id,
            expected_version=payload.expected_version,
            target_status=payload.target_status,
            approved_tender_version_id=approved_ver_id,
            clear_missing_items=payload.clear_missing_items,
            assigned_reviewer_id=reviewer_id,
            submitted_by_id=actor_id if payload.target_status == "IN_REVIEW" else None,
        )
        # A version that moved after our read would clear items we never recorded.
        if rowcount == 0 or read_version != payload.expected_version:
            OPTIMISTIC_LOCK_CONFLICTS.inc()
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "OPTIMISTIC_LOCK_CONFLICT",
                    "section_id": str(section_id),
                    "expected_version": payload.expected_version,
                    "actual_version": read_version,
                },
            )

        # Expire in-memory section so we read the updated state cleanly
        session.expire(section)
        updated_section = await self._repository.get_bid_section(
            session, tenant_id, tender_id, section_id
        )
        if updated_section is None:
            raise HTTPException(status_code=404, detail="Bid section not found after update.")

        if payload.target_status == "APPROVED" and tender.current_version_id is not None:
            await self._repository.create_approval_record(
                session,
                ApprovalRecord(
                    id=uuid4(),
                    tenant_id=tenant_id,
                    bid_section_id=section_id,
                    tender_version_id=tender.current_version_id,
                    reviewer_id=actor_id,
                    decision="APPROVED",
                    rationale=payload.rationale,
                ),
            )
            all_sections = await self._repository.list_bid_sections_with_reviewers(
                session, tenant_id, tender_id
            )
            if all_sections and all(
                s.status == "APPROVED"
                and s.approved_tender_version_id == tender.current_version_id
                for s, _ in all_sections
            ):
                tender.status = "APPROVED"

        await self._repository.create_outbox_event(
            session,
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender_id,
                event_type="BID_SECTION_TRANSITIONED",
                payload_json={
                    "section_id": str(section_id),
                    "section_key": updated_section.section_key,
                    "from_status": previous_status,
                    "to_status": payload.target_status,
                    "version": updated_section.version,
                },
                status="PENDING",
            ),
        )

        acknowledgement: dict[str, Any] = (
            {
                "acknowledged_missing_items": acknowledged_items,
                "evidence": evidence,
                "acknowledged_by": str(actor_id),
                "acknowledged_at": datetime.now(UTC).isoformat(),
            }
            if acknowledged_items
            else {}
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action="BID_SECTION_APPROVED" if payload.target_status == "APPROVED" else "BID_SECTION_TRANSITIONED",
            entity_type="BID_SECTION",
            entity_id=section_id,
            payload={
                "section_key": updated_section.section_key,
                "from_status": previous_status,
                "to_status": payload.target_status,
                "rationale": payload.rationale,
                "version": updated_section.version,
                "approved_tender_version_id": (
                    str(updated_section.approved_tender_version_id)
                    if updated_section.approved_tender_version_id
                    else None
                ),
                **acknowledgement,
            },
        )

        response_model = TransitionSectionResponse(
            id=updated_section.id,
            tender_id=updated_section.tender_id,
            section_key=updated_section.section_key,
            previous_status=previous_status,
            status=updated_section.status,
            version=updated_section.version,
            approved_tender_version_id=updated_section.approved_tender_version_id,
            tender_status=tender.status,
        )
        body = response_model.model_dump(mode="json")

        saved = await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=body,
        )
        await session.commit()
        return saved["status_code"], saved["body"]

    async def export_bid(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: BidExportRequest,
    ) -> tuple[int, dict[str, Any]]:
        """Enforce stale-version and supplier compliance gate on final bid export."""
        await set_tenant_context(session, tenant_id)
        endpoint = f"POST:/api/v1/tenders/{tender_id}/bids/export"
        request_hash = self._idempotency.compute_request_hash(payload.model_dump(mode="json"))

        if not payload.draft_preview:
            await self._require_role(session, tenant_id, actor_id, [SIGNATORY_ROLE])

        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        if cached is not None:
            return cached["status_code"], cached["body"]

        tender = await self._repository.get_tender(session, tenant_id, tender_id)
        if tender is None or tender.current_version_id is None:
            raise HTTPException(status_code=404, detail="Tender or active version not found.")

        current_ver = await self._repository.get_tender_version(
            session, tenant_id, tender.current_version_id
        )
        if current_ver is None:
            raise HTTPException(status_code=404, detail="Current tender version not found.")

        sections = await self._repository.list_bid_sections_with_reviewers(
            session, tenant_id, tender_id
        )
        evals = await self._repository.list_supplier_evaluations_with_names(
            session, tenant_id, current_ver.id
        )

        blocking_sections: list[dict[str, Any]] = []
        missing_documents: list[str] = []
        for sec, reviewer_name in sections:
            missing_list = list(sec.missing_items_json or [])
            missing_documents.extend(str(m) for m in missing_list)
            is_approved_for_current = (
                sec.status == "APPROVED"
                and sec.approved_tender_version_id == current_ver.id
                and len(missing_list) == 0
            )
            if not is_approved_for_current:
                blocking_sections.append(
                    {
                        "section_id": str(sec.id),
                        "section_key": sec.section_key,
                        "status": sec.status,
                        "approved_tender_version_id": (
                            str(sec.approved_tender_version_id)
                            if sec.approved_tender_version_id
                            else None
                        ),
                        "assigned_reviewer_name": reviewer_name,
                        "missing_items": missing_list,
                    }
                )

        non_compliant_suppliers = [
            {
                "supplier_id": str(ev.supplier_id),
                "legal_name": legal_name,
                "compliance_status": ev.compliance_status,
                "gap_reasons": list(ev.gap_reasons_json),
            }
            for ev, legal_name in evals
            if ev.compliance_status != "COMPLIANT"
        ]
        compliant_count = sum(1 for ev, _ in evals if ev.compliance_status == "COMPLIANT")

        if payload.draft_preview:
            body: dict[str, Any] = {
                "tender_id": str(tender.id),
                "tender_version_number": current_ver.version_number,
                "submittable": False,
                "watermark": "NON-SUBMITTABLE DRAFT PREVIEW",
                "blocking_sections": blocking_sections,
                "missing_documents": missing_documents,
            }
            saved = await self._idempotency.save_response(
                session=session,
                tenant_id=tenant_id,
                idempotency_key=idempotency_key,
                endpoint=endpoint,
                request_hash=request_hash,
                response_status=200,
                response_body_json=body,
            )
            await session.commit()
            return saved["status_code"], saved["body"]

        if tender.archived_at is not None:
            EXPORT_LOCK_BLOCKS.inc()
            raise HTTPException(status_code=409, detail={"code": "TENDER_ARCHIVED"})

        if tender.notice_status != "OPEN":
            # A cancelled, awarded or closed procedure accepts no bid, whatever its sign-offs.
            EXPORT_LOCK_BLOCKS.inc()
            raise HTTPException(
                status_code=409,
                detail={"code": "TENDER_NOT_OPEN", "notice_status": tender.notice_status},
            )

        if blocking_sections or missing_documents or compliant_count < 1:
            EXPORT_LOCK_BLOCKS.inc()
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "STALE_VERSION_APPROVAL_BLOCKED",
                    "current_tender_version": current_ver.version_number,
                    "blocking_sections": blocking_sections,
                    "missing_documents": missing_documents,
                    "non_compliant_suppliers": non_compliant_suppliers,
                },
            )

        # Four-eyes on the final export: the exporting signatory cannot be the only approver of this version.
        if not payload.draft_preview and await self._repository.count_approvals_by_others(
            session, tenant_id, current_ver.id, actor_id
        ) == 0:
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "SEGREGATION_OF_DUTIES",
                    "message": "At least one section must be approved by a person other than the exporter.",
                },
            )

        canonical_pkg = json.dumps(
            {
                "tender_id": str(tender.id),
                "tender_version_id": str(current_ver.id),
                "tender_version_number": current_ver.version_number,
                "sections": [
                    {"id": str(sec.id), "key": sec.section_key, "version": sec.version}
                    for sec, _ in sections
                ],
                "compliant_suppliers": [
                    str(ev.supplier_id)
                    for ev, _ in evals
                    if ev.compliance_status == "COMPLIANT"
                ],
            },
            sort_keys=True,
            separators=(",", ":"),
        )
        package_sha256 = hashlib.sha256(canonical_pkg.encode("utf-8")).hexdigest()

        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender.id,
            actor_id=actor_id,
            action="BID_EXPORTED",
            entity_type="TENDER_VERSION",
            entity_id=current_ver.id,
            payload={
                "tender_version_number": current_ver.version_number,
                "package_sha256": package_sha256,
                "submittable": True,
            },
        )

        export_body: dict[str, Any] = {
            "tender_id": str(tender.id),
            "tender_version_number": current_ver.version_number,
            "submittable": True,
            "package_sha256": package_sha256,
        }
        saved = await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=export_body,
        )
        await session.commit()
        return saved["status_code"], saved["body"]
