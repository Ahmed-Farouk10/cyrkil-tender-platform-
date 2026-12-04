"""Executive brief renders: refuses a brief whose citations do not resolve, then returns the Typst source or the PDF."""

import logging

import typst
from fastapi import HTTPException

from app.modules.reports.render import render_pdf, render_typst
from app.modules.reports.rules import duplicate_refs, unknown_refs
from app.modules.reports.schemas import BriefDocument

logger = logging.getLogger("cyrkil.reports")


def _check_references(doc: BriefDocument) -> None:
    duplicates = duplicate_refs(doc)
    if duplicates:
        raise HTTPException(status_code=422, detail={"code": "DUPLICATE_REFERENCE", "refs": duplicates})
    unknown = unknown_refs(doc)
    if unknown:
        raise HTTPException(status_code=422, detail={"code": "UNKNOWN_REFERENCE", "refs": unknown})


class BriefReportService:
    """Read-only renders: nothing is stored, audited or written to the database."""

    def source(self, doc: BriefDocument) -> str:
        _check_references(doc)
        return render_typst(doc)

    def pdf(self, doc: BriefDocument) -> bytes:
        _check_references(doc)
        try:
            return render_pdf(doc)
        except typst.TypstError as error:
            logger.error("executive brief failed to compile: %s", error.message)
            raise HTTPException(status_code=500, detail={"code": "REPORT_RENDER_FAILED"}) from error
