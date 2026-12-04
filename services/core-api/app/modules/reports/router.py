"""HTTP routes of the executive brief renders. No logic here: delegates to BriefReportService."""

from fastapi import APIRouter
from fastapi.responses import Response

from app.modules.reports.schemas import BriefDocument
from app.modules.reports.service import BriefReportService

router = APIRouter(prefix="/api/v1/reports", tags=["reports"])
_service = BriefReportService()


# Plain def: Typst compiles on the CPU, so FastAPI runs it in its thread pool instead of blocking the event loop.
@router.post("/brief.pdf")
def render_brief_pdf(payload: BriefDocument) -> Response:
    """The executive brief as a PDF, with a DRAFT watermark until a person approves it."""
    return Response(
        content=_service.pdf(payload),
        media_type="application/pdf",
        headers={"Content-Disposition": 'inline; filename="executive-brief.pdf"', "Cache-Control": "no-store"},
    )


@router.post("/brief.typ")
def render_brief_source(payload: BriefDocument) -> Response:
    """The same brief as Typst source, for download."""
    return Response(
        content=_service.source(payload).encode("utf-8"),
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="executive-brief.typ"', "Cache-Control": "no-store"},
    )
