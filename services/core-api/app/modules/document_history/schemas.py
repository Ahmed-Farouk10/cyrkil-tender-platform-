"""Request and response models of document version history and re-review."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

_SHA256 = r"^[0-9a-f]{64}$"
MAX_TEXT_CHARS = 1_000_000


class AddVersionRequest(BaseModel):
    document_name: str = Field(min_length=1, max_length=200)
    source: str = Field(min_length=1, max_length=200)
    change_note: str = Field(min_length=1, max_length=500)
    sha256: str = Field(pattern=_SHA256)
    extracted_text: str | None = Field(default=None, max_length=MAX_TEXT_CHARS)

    @field_validator("document_name", "source", "change_note")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("must not be blank")
        return stripped


class StorageVersionRequest(BaseModel):
    key: str = Field(..., min_length=1, max_length=300)
    filename: str = Field(..., min_length=1, max_length=300)
    sha256: str = Field(..., pattern=r"^[0-9a-f]{64}$")
    change_note: str = Field(..., min_length=1, max_length=2000)


class VersionItem(BaseModel):
    id: UUID
    document_name: str
    version_number: int
    sha256: str
    source: str
    change_note: str
    has_text: bool
    # TEXT, or OCR when the text was read from a scan or image: check it against the original.
    text_source: str = "TEXT"
    is_current: bool
    recorded_at: datetime
    # The uploaded file this version came from, when it was uploaded; the file is served by the document download.
    file_document_id: UUID | None = None


class VersionListResponse(BaseModel):
    tender_id: UUID
    versions: list[VersionItem]


class DiffLineItem(BaseModel):
    op: Literal["SAME", "ADDED", "REMOVED"]
    text: str


class CompareVersionsResponse(BaseModel):
    tender_id: UUID
    document_name: str
    from_version: VersionItem
    to_version: VersionItem
    content_changed: bool
    added: int
    removed: int
    lines: list[DiffLineItem]


class MakeCurrentResponse(BaseModel):
    version: VersionItem
    reapproval_required_sections: list[str]


class AssignReviewerRequest(BaseModel):
    reviewer_id: UUID


class AssignReviewerResponse(BaseModel):
    section_key: str
    assigned_reviewer_id: UUID
