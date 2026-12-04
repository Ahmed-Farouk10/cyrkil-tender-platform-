"""HTTP route of the OCDS export. No logic here: delegates to OcdsService."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.ocds.rules import ocds_json
from app.modules.ocds.service import OcdsService

router = APIRouter(prefix="/api/v1/tenders", tags=["ocds"])
_service = OcdsService()


@router.get("/{tender_id}/ocds")
async def export_tender_ocds(
    tender_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> Response:
    """The tender as an OCDS 1.1 release package: one release per version, the award, and any cancellation."""
    package = await _service.package(session, x_tenant_id, tender_id)
    return Response(content=ocds_json(package), media_type="application/json")
