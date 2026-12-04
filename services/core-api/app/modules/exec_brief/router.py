"""HTTP routes of the executive brief. No logic here: delegates to ExecBriefService."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.responses import Response
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.exec_brief.schemas import (
    AddRequest,
    ApproveRequest,
    ApproveResponse,
    ExecBriefResponse,
    ExecContext,
    HideRequest,
)
from app.modules.exec_brief.service import ExecBriefService

router = APIRouter(tags=["exec-brief"])
_service = ExecBriefService()


def _parse_context(raw: str | None) -> ExecContext:
    """The browser's registry and signal context, as JSON in the `context` query value. Empty when absent."""
    if not raw:
        return ExecContext()
    try:
        return ExecContext.model_validate_json(raw)
    except ValidationError as err:
        raise HTTPException(status_code=422, detail={"code": "INVALID_CONTEXT", "errors": err.error_count()}) from err


@router.get("/api/v1/tenders/{tender_id}/exec-brief", response_model=ExecBriefResponse)
async def get_exec_brief(
    tender_id: UUID,
    context: str | None = Query(default=None, max_length=20000),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> ExecBriefResponse:
    """The brief assembled from stored facts. An approved brief whose inputs changed is flipped to NEEDS_REAPPROVAL."""
    return await _service.view(session, x_tenant_id, x_actor_id, tender_id, _parse_context(context))


@router.post("/api/v1/tenders/{tender_id}/exec-brief/hide", response_model=ExecBriefResponse)
async def hide_bullet(
    tender_id: UUID,
    payload: HideRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> ExecBriefResponse:
    return await _service.hide(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.post("/api/v1/tenders/{tender_id}/exec-brief/add", response_model=ExecBriefResponse)
async def add_point(
    tender_id: UUID,
    payload: AddRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> ExecBriefResponse:
    return await _service.add(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.post("/api/v1/tenders/{tender_id}/exec-brief/approve", response_model=ApproveResponse)
async def approve_exec_brief(
    tender_id: UUID,
    payload: ApproveRequest | None = None,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> ApproveResponse:
    """Only the authorised signatory may approve. Stores the approved PDF, in the approver's language, in the Evidence Vault."""
    return await _service.approve(
        session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload or ApproveRequest()
    )


@router.get("/api/v1/tenders/{tender_id}/exec-brief.pdf")
async def get_exec_brief_pdf(
    tender_id: UUID,
    lang: Literal["en", "fr"] = "en",
    context: str | None = Query(default=None, max_length=20000),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> Response:
    """The brief as PDF. Watermarked DRAFT until approved."""
    data = await _service.document_bytes(session, x_tenant_id, tender_id, lang, False, _parse_context(context))
    return Response(
        content=data,
        media_type="application/pdf",
        headers={"Content-Disposition": 'inline; filename="executive-brief.pdf"', "Cache-Control": "no-store"},
    )


@router.get("/api/v1/tenders/{tender_id}/exec-brief.typ")
async def get_exec_brief_source(
    tender_id: UUID,
    lang: Literal["en", "fr"] = "en",
    context: str | None = Query(default=None, max_length=20000),
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> Response:
    """The same brief as Typst source, for download."""
    data = await _service.document_bytes(session, x_tenant_id, tender_id, lang, True, _parse_context(context))
    return Response(
        content=data,
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="executive-brief.typ"', "Cache-Control": "no-store"},
    )
