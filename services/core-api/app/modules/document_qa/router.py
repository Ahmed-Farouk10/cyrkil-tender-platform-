"""HTTP routes of document Q&A. No logic here: delegates to DocumentQaService."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.document_qa.schemas import (
    AiUsageOut,
    AskRequest,
    AskResponse,
    ConfirmAnswerResponse,
    IndexDocumentResponse,
    ReindexResponse,
)
from app.modules.document_qa.service import DocumentQaService

router = APIRouter(tags=["document-qa"])
_service = DocumentQaService()


@router.post("/api/v1/tenders/{tender_id}/documents/{document_id}/index", response_model=IndexDocumentResponse)
async def index_document(
    tender_id: UUID,
    document_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> IndexDocumentResponse:
    """Split an uploaded document into passages and embed them. If the embedding service fails, the passages are still kept."""
    return await _service.index_document(session, x_tenant_id, x_actor_id, tender_id, document_id, idempotency_key)


@router.post("/api/v1/tenders/{tender_id}/reindex-embeddings", response_model=ReindexResponse)
async def reindex_embeddings(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> ReindexResponse:
    """Embed this tender's passages that have none (for example after the embedding model changed). Resumable."""
    return await _service.reindex_tender(session, x_tenant_id, tender_id, x_actor_id, idempotency_key)


@router.get("/api/v1/ai/usage", response_model=AiUsageOut)
async def ai_usage(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> AiUsageOut:
    """Today's Workers AI spend against the daily ceiling: the account total, and this tenant's share."""
    return await _service.usage_today(session, x_tenant_id)


@router.post("/api/v1/tenders/{tender_id}/ask", response_model=AskResponse)
async def ask_documents(
    tender_id: UUID,
    payload: AskRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> AskResponse:
    """Answer a question from the tender's documents. Every claim is verified against its quote before it is shown."""
    return await _service.ask(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.post("/api/v1/tenders/{tender_id}/ask/{answer_id}/confirm", response_model=ConfirmAnswerResponse)
async def confirm_answer(
    tender_id: UUID,
    answer_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> ConfirmAnswerResponse:
    """A person confirms an answer. Recorded in the audit log."""
    return await _service.confirm(session, x_tenant_id, x_actor_id, tender_id, answer_id, idempotency_key)
