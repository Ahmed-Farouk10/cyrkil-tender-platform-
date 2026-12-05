"""Item breakdown: uploaded documents, cited extraction, human confirmation, deterministic compliance."""

import asyncio
import hashlib
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal, TypeVar
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.document_store import (
    DocumentStore,
    DocumentStoreError,
    R2DocumentStore,
    document_key,
    document_store_from_settings,
)
from app.core.code_lists import cpv_status, hs_status
from app.core.idempotency import IdempotencyService
from app.db.models import (
    BoqItem,
    OutboxEvent,
    Supplier,
    SupplierCertificate,
    Tender,
    TenderDocument,
    TenderVersion,
)
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.diff.repository import DiffRepository
from app.modules.diff.rules import evaluate_supplier_certs
from app.modules.governance.repository import GovernanceRepository
from app.modules.items.documents import (
    MAX_STORAGE_UPLOAD_BYTES,
    MAX_UPLOAD_BYTES,
    TEXT_SOURCE,
    Extraction,
    content_type_of,
    extension_of,
    extract_document,
    reject,
    text_pages,
)
from app.modules.items.repository import UPLOAD_KIND, ItemRepository
from app.modules.items.rules import (
    check_field,
    item_compliance,
    normalize,
    quote_on_page,
)
from app.modules.items.schemas import MAX_ITEMS, CitedField, DeliveryPlace, to_quantity
from app.modules.sector_fields.service import SectorFieldService

Response = TypeVar("Response", bound=BaseModel)


class ExtractedItemInput(BaseModel):
    """One item the AI worker proposes; nothing in it is trusted until checked against the document."""

    description: CitedField
    quantity: CitedField | None = None
    unit: CitedField | None = None
    specifications: list[CitedField] = Field(default_factory=list, max_length=100)
    certificates: list[CitedField] = Field(default_factory=list, max_length=100)


class StoreItemsRequest(BaseModel):
    items: list[ExtractedItemInput] = Field(..., max_length=MAX_ITEMS)
    provider: str = Field(..., min_length=1, max_length=64)


class StoreItemsResponse(BaseModel):
    document_id: UUID
    items_created: int
    already_extracted: bool = False


UPLOAD_URL_TTL_SECONDS = 600


class UploadCapability(BaseModel):
    """How big a file may be. storage_max_bytes is null when files cannot go straight to storage."""

    direct_max_bytes: int
    storage_max_bytes: int | None


class UploadUrlRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=300)
    size_bytes: int = Field(..., ge=1)


class UploadUrlResponse(BaseModel):
    upload_url: str
    key: str
    method: Literal["PUT"] = "PUT"
    content_type: str
    content_length: int
    expires_in: int


class FromStorageRequest(BaseModel):
    key: str = Field(..., min_length=1, max_length=300)
    filename: str = Field(..., min_length=1, max_length=300)
    sha256: str = Field(..., pattern=r"^[0-9a-f]{64}$")


class DocumentUploadResponse(BaseModel):
    document_id: UUID
    document_version_id: UUID
    filename: str
    sha256: str
    pages: dict[int, str]
    text_source: str = TEXT_SOURCE
    already_uploaded: bool = False
    items_extracted: int = 0


class HsProposalRequest(BaseModel):
    proposed_hs_code: str | None = Field(default=None, max_length=16)
    proposed_cpv_code: str | None = Field(default=None, max_length=32)
    confidence: float = Field(..., ge=0.0, le=1.0)
    verbatim_quote: str = Field(..., min_length=1, max_length=4000)
    rationale: str = Field(..., min_length=1, max_length=4000)
    matched_because: list[str] = Field(default_factory=list, max_length=50)
    missing_for_compliance: list[str] = Field(default_factory=list, max_length=200)
    provider: str = Field(default="unknown", max_length=64)


class ConfirmItemRequest(BaseModel):
    # The HS code on screen when the person confirmed; a different stored one is a conflict.
    hs_code: str | None = None


class HsProposalDTO(BaseModel):
    hs_code: str | None = None
    cpv_code: str | None = None
    confidence: str
    verbatim_quote: str
    quote_verified: bool
    rationale: str
    matched_because: list[str] = Field(default_factory=list)
    missing_for_compliance: list[str] = Field(default_factory=list)
    provider: str
    # Checked against the official lists before anything is stored; a failed check leaves the code null.
    hs_check: str | None = None
    cpv_check: str | None = None


class SupplierItemCompliance(BaseModel):
    supplier_id: UUID
    legal_name: str
    status: str
    certificate_gaps: list[str] = Field(default_factory=list)
    unevidenced_specifications: list[str] = Field(default_factory=list)


class ItemDTO(BaseModel):
    id: UUID
    item_code: str
    source: str
    description: str
    quantity: str | None = None
    unit: str | None = None
    cpv_code: str | None = None
    hs_code: str | None = None
    hs_source: str = "UNKNOWN"
    match_status: str
    verification_status: str
    required_certs: list[str] = Field(default_factory=list)
    fields: dict[str, CitedField] = Field(default_factory=dict)
    specifications: list[CitedField] = Field(default_factory=list)
    certificates: list[CitedField] = Field(default_factory=list)
    hs: HsProposalDTO | None = None
    document_id: UUID | None = None
    confirmed_at: datetime | None = None
    confirmed_by_name: str | None = None
    compliance: list[SupplierItemCompliance] = Field(default_factory=list)


class DocumentDTO(BaseModel):
    id: UUID
    filename: str
    sha256: str
    document_version_id: UUID
    text_source: str = TEXT_SOURCE


class TenderItemsResponse(BaseModel):
    tender_id: UUID
    tender_version_id: UUID
    version_number: int
    delivery_place: list[DeliveryPlace] | None = None
    documents: list[DocumentDTO]
    items: list[ItemDTO]


def _min_valid_date(version: TenderVersion) -> date:
    closing = version.closing_at_utc.date() if version.closing_at_utc else datetime.now(UTC).date()
    return closing + timedelta(days=version.bid_validity_days)


def _stored(item: BoqItem, key: str) -> list[CitedField]:
    return [CitedField.model_validate(f) for f in (item.details_json or {}).get(key, [])]


@dataclass(frozen=True)
class StoredDocument:
    filename: str
    content_type: str
    data: bytes


def _store_unavailable() -> HTTPException:
    return HTTPException(
        status_code=502,
        detail={"code": "DOCUMENT_STORE_UNAVAILABLE", "message": "The document could not be saved. Try again."},
    )


class ItemService:
    def __init__(self, files: DocumentStore | None = None) -> None:
        self._repository = ItemRepository()
        self._idempotency = IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()
        self._sector_fields = SectorFieldService()
        self._diff = DiffRepository()
        self._files = files or document_store_from_settings(settings)

    async def list_items(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> TenderItemsResponse:
        tender, version = await self._active(session, tenant_id, tender_id)
        items = await self._repository.list_items(session, version.id)
        documents = await self._repository.list_uploads(session, tender.id)
        return TenderItemsResponse(
            tender_id=tender.id,
            tender_version_id=version.id,
            version_number=version.version_number,
            delivery_place=version.delivery_place,
            documents=[
                DocumentDTO(
                    id=d.id, filename=d.filename, sha256=d.sha256_hash, document_version_id=d.tender_version_id,
                    text_source=d.text_source,
                )
                for d in documents
            ],
            items=await self._dtos(session, version, items),
        )

    async def upload_document(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        filename: str,
        data: bytes,
    ) -> DocumentUploadResponse:
        filename = filename.replace("\\", "/").rsplit("/", 1)[-1].strip()[:200]
        extraction = await asyncio.to_thread(extract_document, filename, data)
        sha256 = hashlib.sha256(data).hexdigest()

        async def store() -> DocumentUploadResponse:
            document, already, version = await self.store_document_file(
                session, tenant_id, actor_id, tender_id, filename, data, extraction.text, sha256, extraction.source
            )
            if not already:
                await self._sector_fields.record_unversioned_document(session, tenant_id, tender_id, actor_id, document)
            return DocumentUploadResponse(
                document_id=document.id,
                document_version_id=version.id,
                filename=document.filename,
                sha256=sha256,
                pages=text_pages(document.extracted_text or ""),
                text_source=document.text_source,
                already_uploaded=already,
                items_extracted=await self._repository.count_document_items(session, version.id, document.id),
            )

        return await self._once(
            session, tenant_id, actor_id, idempotency_key, f"POST:/api/v1/tenders/{tender_id}/documents",
            {"filename": filename, "sha256": sha256}, DocumentUploadResponse, store,
        )

    async def store_document_file(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        filename: str,
        data: bytes,
        text: str,
        sha256: str,
        text_source: str = TEXT_SOURCE,
        existing_key: str | None = None,
    ) -> tuple[TenderDocument, bool, TenderVersion]:
        """Keep an uploaded file and its text on the current version. Adds rows but never commits: the caller does.

        Returns the document, whether it was already uploaded, and the version it sits on.
        """
        tender, version = await self._active(session, tenant_id, tender_id, lock=True)
        document = await self._repository.find_upload(session, version.id, sha256)
        if document is not None:
            return document, True, version
        extension = extension_of(filename)
        content_type = content_type_of(extension)
        if existing_key is None:
            key = document_key(tenant_id, tender.id, version.version_number, sha256, extension)
            # Written before the row, so a row never points at a file that was not stored. The key is
            # content-addressed, so a retry after a failed commit overwrites identical bytes.
            try:
                await self._files.put(key, data, content_type)
            except DocumentStoreError as exc:
                raise _store_unavailable() from exc
        else:
            key = existing_key  # already in storage: the browser put it there and read_stored_upload checked it
        document = TenderDocument(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_version_id=version.id,
            filename=filename,
            doc_kind=UPLOAD_KIND,
            sha256_hash=sha256,
            is_restricted=False,
            storage_uri=f"{self._files.scheme}://{key}",
            storage_key=key,
            content_type=content_type,
            size_bytes=len(data),
            extracted_text=text,
            text_source=text_source,
        )
        session.add(document)
        await session.flush()
        await self._record(
            session, tender, actor_id, "TENDER_DOCUMENT_UPLOADED", "tender_document", document.id,
            {"filename": filename, "sha256": sha256},
        )
        return document, False, version

    def upload_capability(self) -> UploadCapability:
        return UploadCapability(
            direct_max_bytes=MAX_UPLOAD_BYTES,
            storage_max_bytes=MAX_STORAGE_UPLOAD_BYTES if isinstance(self._files, R2DocumentStore) else None,
        )

    def _require_storage(self) -> R2DocumentStore:
        if not isinstance(self._files, R2DocumentStore):
            raise HTTPException(
                status_code=404,
                detail={"code": "DIRECT_UPLOAD_ONLY", "message": "Large uploads are not available on this server."},
            )
        return self._files

    async def issue_upload_url(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: UploadUrlRequest,
    ) -> UploadUrlResponse:
        """A signed PUT for one object under this tender. The URL is not stored: a replay would hand out a live URL."""
        store = self._require_storage()
        if payload.size_bytes > MAX_STORAGE_UPLOAD_BYTES:
            raise reject(413, "DOCUMENT_TOO_LARGE", "The file is larger than 50 MB.")
        extension = extension_of(payload.filename)
        if not extension:
            raise reject(415, "UNSUPPORTED_DOCUMENT", "Only PDF, DOCX, TXT, PNG and JPG files can be read.")
        await set_tenant_context(session, tenant_id)
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})
        tender, _ = await self._active(session, tenant_id, tender_id)
        content_type = content_type_of(extension)
        key = f"tenders/{tenant_id}/{tender_id}/{uuid4()}"
        url = store.presign_put(key, content_type, payload.size_bytes)
        await self._record(
            session, tender, actor_id, "DOCUMENT_UPLOAD_URL_ISSUED", "tender", tender.id,
            {"key": key, "size_bytes": payload.size_bytes, "content_type": content_type, "idempotency_key": idempotency_key},
        )
        await session.commit()
        return UploadUrlResponse(
            upload_url=url,
            key=key,
            content_type=content_type,
            content_length=payload.size_bytes,
            expires_in=UPLOAD_URL_TTL_SECONDS,
        )

    async def read_stored_upload(
        self, tenant_id: UUID, tender_id: UUID, key: str, filename: str, sha256: str
    ) -> tuple[bytes, Extraction]:
        """The object the browser put in storage, checked against its sha256 and read like any upload.

        The key must be exactly this tenant's and tender's prefix plus one UUID, so a tender cannot read another's object.
        """
        store = self._require_storage()
        prefix = f"tenders/{tenant_id}/{tender_id}/"
        try:
            valid = key.startswith(prefix) and key == f"{prefix}{UUID(key[len(prefix):])}"
        except ValueError:
            valid = False
        if not valid:
            raise reject(422, "INVALID_UPLOAD_KEY", "The upload does not belong to this tender.")
        try:
            data = await store.get(key)
        except DocumentStoreError as exc:
            raise _store_unavailable() from exc
        if data is None:
            raise HTTPException(
                status_code=404,
                detail={"code": "UPLOAD_NOT_FOUND", "message": "The uploaded file was not found. Upload it again."},
            )
        if len(data) > MAX_STORAGE_UPLOAD_BYTES:
            raise reject(413, "DOCUMENT_TOO_LARGE", "The file is larger than 50 MB.")
        if hashlib.sha256(data).hexdigest() != sha256:
            raise reject(422, "CHECKSUM_MISMATCH", "The file does not match the checksum that was sent.")
        extraction = await asyncio.to_thread(extract_document, filename, data, MAX_STORAGE_UPLOAD_BYTES)
        return data, extraction

    async def upload_from_storage(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: FromStorageRequest,
    ) -> DocumentUploadResponse:
        filename = payload.filename.replace("\\", "/").rsplit("/", 1)[-1].strip()[:200]
        data, extraction = await self.read_stored_upload(tenant_id, tender_id, payload.key, filename, payload.sha256)

        async def store() -> DocumentUploadResponse:
            document, already, version = await self.store_document_file(
                session, tenant_id, actor_id, tender_id, filename, data, extraction.text, payload.sha256,
                extraction.source, existing_key=payload.key,
            )
            if not already:
                await self._sector_fields.record_unversioned_document(session, tenant_id, tender_id, actor_id, document)
            return DocumentUploadResponse(
                document_id=document.id,
                document_version_id=version.id,
                filename=document.filename,
                sha256=payload.sha256,
                pages=text_pages(document.extracted_text or ""),
                text_source=document.text_source,
                already_uploaded=already,
                items_extracted=await self._repository.count_document_items(session, version.id, document.id),
            )

        return await self._once(
            session, tenant_id, actor_id, idempotency_key,
            f"POST:/api/v1/tenders/{tender_id}/documents/from-storage",
            {"key": payload.key, "filename": filename, "sha256": payload.sha256}, DocumentUploadResponse, store,
        )

    async def download_document(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, document_id: UUID
    ) -> StoredDocument:
        """The original file of an uploaded document. Tenant isolation comes from row-level security."""
        await set_tenant_context(session, tenant_id)
        document = await session.get(TenderDocument, document_id)
        version = await session.get(TenderVersion, document.tender_version_id) if document else None
        if document is None or version is None or version.tender_id != tender_id or document.doc_kind != UPLOAD_KIND:
            raise HTTPException(status_code=404, detail="Document not found.")
        if document.storage_key is None:
            raise HTTPException(
                status_code=404,
                detail={
                    "code": "FILE_NOT_STORED",
                    "message": "This document was saved before files were kept. Upload it again.",
                },
            )
        try:
            data = await self._files.get(document.storage_key)
        except DocumentStoreError as exc:
            raise _store_unavailable() from exc
        if data is None:
            raise HTTPException(
                status_code=404, detail={"code": "FILE_MISSING", "message": "The stored file is missing."}
            )
        return StoredDocument(
            filename=document.filename,
            content_type=document.content_type or "application/octet-stream",
            data=data,
        )

    async def store_extracted_items(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        document_id: UUID,
        idempotency_key: str,
        payload: StoreItemsRequest,
    ) -> StoreItemsResponse:
        async def store() -> StoreItemsResponse:
            tender, version = await self._active(session, tenant_id, tender_id, lock=True)
            document = await session.get(TenderDocument, document_id)
            if document is None or document.tender_version_id != version.id or document.doc_kind != UPLOAD_KIND:
                raise HTTPException(status_code=404, detail="Document not found on the current tender version.")
            existing = await self._repository.count_document_items(session, version.id, document.id)
            if existing:
                return StoreItemsResponse(document_id=document.id, items_created=existing, already_extracted=True)
            pages = text_pages(document.extracted_text or "")
            prefix = f"DOC-{document.sha256_hash[:6]}"
            for number, proposed in enumerate(payload.items, start=1):
                code = f"{prefix}-{number:03d}"
                session.add(self._document_item(tenant_id, version.id, document.id, code, proposed, pages))
            if payload.items:
                await self._record(
                    session, tender, actor_id, "TENDER_ITEMS_EXTRACTED", "tender_document", document.id,
                    {"items": len(payload.items), "provider": payload.provider, "sha256": document.sha256_hash},
                )
            return StoreItemsResponse(document_id=document.id, items_created=len(payload.items))

        return await self._once(
            session, tenant_id, actor_id, idempotency_key,
            f"POST:/api/v1/tenders/{tender_id}/documents/{document_id}/items",
            payload.model_dump(mode="json"), StoreItemsResponse, store,
        )

    def _document_item(
        self,
        tenant_id: UUID,
        version_id: UUID,
        document_id: UUID,
        item_code: str,
        proposed: ExtractedItemInput,
        pages: dict[int, str],
    ) -> BoqItem:
        description = check_field(proposed.description, version_id, pages)
        quantity = proposed.quantity and check_field(proposed.quantity, version_id, pages, number=True)
        unit = proposed.unit and check_field(proposed.unit, version_id, pages)
        fields = {"description": description, "quantity": quantity, "unit": unit}
        details = {
            "fields": {k: v.model_dump(mode="json") for k, v in fields.items() if v},
            "specifications": [
                check_field(f, version_id, pages).model_dump(mode="json") for f in proposed.specifications
            ],
            "certificates": [check_field(f, version_id, pages).model_dump(mode="json") for f in proposed.certificates],
        }
        return BoqItem(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_version_id=version_id,
            document_id=document_id,
            item_code=item_code,
            description=description.value,
            # A quantity or unit without a quote in the document stays a proposal in details only.
            quantity=to_quantity(quantity.value) if quantity and quantity.citation else None,
            unit_of_measure=unit.value[:32] if unit and unit.citation else None,
            required_certs_json=[],
            match_status="NEEDS_REVIEW",
            source="DOCUMENT",
            verification_status="NEEDS_REVIEW",
            details_json=details,
        )

    async def store_hs_proposal(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        item_id: UUID,
        idempotency_key: str,
        payload: HsProposalRequest,
    ) -> ItemDTO:
        async def store() -> ItemDTO:
            tender, version = await self._active(session, tenant_id, tender_id, lock=True)
            item = await self._item(session, version, item_id)
            cited = _stored(item, "specifications") + _stored(item, "certificates")
            item_text = normalize("\n".join([item.description, *(f.citation.verbatim_quote for f in cited if f.citation)]))
            hs_check = hs_status(payload.proposed_hs_code) if payload.proposed_hs_code else None
            cpv_check = cpv_status(payload.proposed_cpv_code) if payload.proposed_cpv_code else None
            hs_code = payload.proposed_hs_code if hs_check == "VALID_STRUCTURE" else None
            proposal = HsProposalDTO(
                hs_code=hs_code,
                cpv_code=payload.proposed_cpv_code if cpv_check == "OFFICIAL_CPV_2008" else None,
                hs_check=hs_check,
                cpv_check=cpv_check,
                confidence=f"{payload.confidence:.2f}",
                verbatim_quote=payload.verbatim_quote,
                quote_verified=normalize(payload.verbatim_quote) in item_text,
                rationale=payload.rationale,
                matched_because=[p for p in payload.matched_because if p.strip() and normalize(p) in item_text],
                missing_for_compliance=payload.missing_for_compliance,
                provider=payload.provider,
            )
            item.details_json = {**(item.details_json or {}), "hs": proposal.model_dump(mode="json")}
            if hs_code:
                item.hs_code = hs_code
                item.hs_source = "AI_SUGGESTED"
                item.match_status = "NEEDS_REVIEW"
            await self._record(
                session, tender, actor_id, "ITEM_HS_PROPOSED", "boq_item", item.id,
                {"item_code": item.item_code, "hs_code": payload.proposed_hs_code, "provider": payload.provider},
            )
            await session.flush()
            return (await self._dtos(session, version, [item]))[0]

        return await self._once(
            session, tenant_id, actor_id, idempotency_key, f"POST:/api/v1/tenders/{tender_id}/items/{item_id}/match",
            payload.model_dump(mode="json"), ItemDTO, store,
        )

    async def confirm_item(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        item_id: UUID,
        idempotency_key: str,
        payload: ConfirmItemRequest,
    ) -> ItemDTO:
        """A person accepts the item. Only here do cited certificates become required certificates."""

        async def store() -> ItemDTO:
            tender, version = await self._active(session, tenant_id, tender_id, lock=True)
            item = await self._item(session, version, item_id)
            if item.source == "PLACEHOLDER" and not item.hs_code:
                raise HTTPException(status_code=409, detail={"code": "NOTHING_TO_CONFIRM"})
            if payload.hs_code != item.hs_code:
                raise HTTPException(status_code=409, detail={"code": "ITEM_CHANGED"})
            if item.verification_status == "VERIFIED" and (not item.hs_code or item.match_status == "VERIFIED"):
                return (await self._dtos(session, version, [item]))[0]
            document = await session.get(TenderDocument, item.document_id) if item.document_id else None
            cited: list[str] = []
            if document is not None:
                pages = text_pages(document.extracted_text or "")
                cited = [
                    f.value
                    for f in _stored(item, "certificates")
                    # Checked again against the stored document, in the version the citation names.
                    if quote_on_page(f, document.tender_version_id, pages)
                ]
            before = [str(c) for c in item.required_certs_json or []]
            required = list(dict.fromkeys([*before, *cited]))
            item.required_certs_json = required
            item.verification_status = "VERIFIED"
            if item.hs_code:
                item.match_status = "VERIFIED"
                item.hs_source = "CONFIRMED"
            item.confirmed_by = actor_id
            item.confirmed_at = datetime.now(UTC)
            reopened: list[str] = []
            if required != before:
                reopened = await self._apply_new_requirements(session, tender, version, item)
            await self._record(
                session, tender, actor_id, "ITEM_CONFIRMED", "boq_item", item.id,
                {
                    "item_code": item.item_code,
                    "hs_code": item.hs_code,
                    "required_certs": required,
                    "sections_needing_reapproval": reopened,
                },
            )
            await session.flush()
            return (await self._dtos(session, version, [item]))[0]

        return await self._once(
            session, tenant_id, actor_id, idempotency_key, f"POST:/api/v1/tenders/{tender_id}/items/{item_id}/confirm",
            payload.model_dump(mode="json"), ItemDTO, store,
        )

    async def _apply_new_requirements(
        self, session: AsyncSession, tender: Tender, version: TenderVersion, item: BoqItem
    ) -> list[str]:
        """Re-evaluate this item's suppliers and reopen sign-offs given before the requirement existed."""
        rows, certs = await self._repository.evaluated_suppliers(session, version.id)
        for evaluation, supplier in rows:
            if evaluation.boq_item_id != item.id:
                continue
            _, gaps = evaluate_supplier_certs(certs[supplier.id], list(item.required_certs_json), _min_valid_date(version))
            if supplier.sanctions_screening_status in ("FLAGGED", "BLOCKED"):
                gaps.append(f"Sanctions screening status is {supplier.sanctions_screening_status}.")
            evaluation.compliance_status = "NON_COMPLIANT" if gaps else "COMPLIANT"
            evaluation.gap_reasons_json = gaps
            evaluation.version += 1
        reopened: list[str] = []
        for section, _ in await self._diff.list_bid_sections_with_reviewers(session, tender.tenant_id, tender.id):
            if section.status in {"APPROVED", "IN_REVIEW"}:
                section.status = "NEEDS_REAPPROVAL"
                section.version += 1
                reopened.append(section.section_key)
        if reopened:
            tender.status = "NEEDS_REAPPROVAL"
            tender.version += 1
        return reopened

    async def _dtos(self, session: AsyncSession, version: TenderVersion, items: list[BoqItem]) -> list[ItemDTO]:
        rows, certs = await self._repository.evaluated_suppliers(session, version.id)
        suppliers = list({supplier.id: supplier for _, supplier in rows}.values())
        names = await self._repository.user_names(session, {i.confirmed_by for i in items if i.confirmed_by})
        return [self._dto(item, names, suppliers, certs, _min_valid_date(version)) for item in items]

    def _dto(
        self,
        item: BoqItem,
        names: dict[UUID, str],
        suppliers: list[Supplier],
        certs: dict[UUID, list[SupplierCertificate]],
        min_valid: date,
    ) -> ItemDTO:
        details = item.details_json or {}
        specifications = _stored(item, "specifications")
        required = [str(c) for c in item.required_certs_json or []]
        # Unconfirmed extractions never drive compliance.
        confirmed_specs = [s.value for s in specifications] if item.verification_status == "VERIFIED" else []
        compliance = []
        for supplier in suppliers:
            status, gaps, unevidenced = item_compliance(required, confirmed_specs, certs.get(supplier.id, []), min_valid)
            compliance.append(
                SupplierItemCompliance(
                    supplier_id=supplier.id,
                    legal_name=supplier.legal_name,
                    status=status,
                    certificate_gaps=gaps,
                    unevidenced_specifications=unevidenced,
                )
            )
        return ItemDTO(
            id=item.id,
            item_code=item.item_code,
            source=item.source,
            description=item.description,
            quantity=None if item.quantity is None else str(item.quantity),
            unit=item.unit_of_measure,
            cpv_code=item.cpv_code,
            hs_code=item.hs_code,
            hs_source=item.hs_source,
            match_status=item.match_status,
            verification_status=item.verification_status,
            required_certs=required,
            fields=details.get("fields", {}),
            specifications=specifications,
            certificates=_stored(item, "certificates"),
            hs=details.get("hs"),
            document_id=item.document_id,
            confirmed_at=item.confirmed_at,
            confirmed_by_name=names.get(item.confirmed_by) if item.confirmed_by else None,
            compliance=compliance,
        )

    async def _active(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, *, lock: bool = False
    ) -> tuple[Tender, TenderVersion]:
        found = await self._repository.active_version(session, tenant_id, tender_id, lock=lock)
        if found is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        return found

    async def _item(self, session: AsyncSession, version: TenderVersion, item_id: UUID) -> BoqItem:
        item = await self._repository.get_item(session, version.id, item_id)
        if item is None:
            raise HTTPException(status_code=404, detail="Item not found on the current tender version.")
        return item

    async def _record(
        self,
        session: AsyncSession,
        tender: Tender,
        actor_id: UUID,
        event: str,
        entity_type: str,
        entity_id: UUID,
        payload: dict[str, Any],
    ) -> None:
        """Outbox event and hash-chained audit entry in the caller's transaction."""
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tender.tenant_id,
                tender_id=tender.id,
                event_type=event,
                status="PENDING",
                payload_json=payload,
            )
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tender.tenant_id,
            tender_id=tender.id,
            actor_id=actor_id,
            action=event,
            entity_type=entity_type,
            entity_id=entity_id,
            payload=payload,
        )

    async def _once(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        endpoint: str,
        request: dict[str, Any],
        model: type[Response],
        action: Callable[[], Awaitable[Response]],
    ) -> Response:
        """Known users only; replay the stored response of a repeated Idempotency-Key (rule 12)."""
        await set_tenant_context(session, tenant_id)
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})
        request_hash = self._idempotency.compute_request_hash(request)
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        if cached is not None:
            return model.model_validate(cached["body"])
        result = await action()
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=result.model_dump(mode="json"),
        )
        await session.commit()
        return result
