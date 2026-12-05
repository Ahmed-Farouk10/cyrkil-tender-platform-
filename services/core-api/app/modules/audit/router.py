"""FastAPI router for audit log retrieval and cryptographic chain verification."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.alerts.router import require_dispatch_token
from app.modules.audit.service import AuditChainAnchor, AuditLogListResponse, AuditService, AuditVerifyResponse

router = APIRouter(prefix="/api/v1/tenders", tags=["audit"])
_service = AuditService()


@router.get("/{tender_id}/audit-log", response_model=AuditLogListResponse)
async def get_tender_audit_log(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> AuditLogListResponse:
    """List hash-chained audit events for a tender."""
    return await _service.list_audit_events(
        session=session,
        tenant_id=x_tenant_id,
        tender_id=tender_id,
    )


@router.get("/{tender_id}/audit-log/verify", response_model=AuditVerifyResponse)
async def verify_tender_audit_log(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> AuditVerifyResponse:
    """Verify the cryptographic SHA-256 hash chain for a tender's audit log."""
    return await _service.verify_chain(
        session=session,
        tenant_id=x_tenant_id,
        tender_id=tender_id,
    )


internal_router = APIRouter(prefix="/internal/audit", tags=["audit"])


class AuditAnchorResponse(BaseModel):
    """Chain tips queued as AUDIT_CHAIN_ANCHOR outbox events for one tenant."""

    tenant_id: UUID
    anchors: list[AuditChainAnchor]


@internal_router.post(
    "/anchor",
    response_model=AuditAnchorResponse,
    dependencies=[Depends(require_dispatch_token)],
)
async def anchor_audit_chains(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> AuditAnchorResponse:
    """Queue every tender chain's verified tip for the external witness. Call it daily, with the dispatch token."""
    anchors = await _service.anchor_chain_tips(session=session, tenant_id=x_tenant_id)
    await session.commit()
    return AuditAnchorResponse(tenant_id=x_tenant_id, anchors=anchors)
