"""Text of user-uploaded tender documents (PDF, DOCX and TXT), with pages separated by form feeds."""

import zipfile
from io import BytesIO
from xml.etree import ElementTree
from xml.parsers import expat

from fastapi import HTTPException
from pypdf import PdfReader

MAX_UPLOAD_BYTES = 4 * 1024 * 1024
MAX_TEXT_CHARS = 100_000
MAX_PDF_PAGES = 500
_MAX_XML_BYTES = 20 * 1024 * 1024
_CONTENT_TYPES = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "txt": "text/plain; charset=utf-8",
}
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def reject(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


def _has_doctype(xml: bytes) -> bool:
    """Entity attacks need a DTD; the parser itself reports one, whatever the file's encoding."""
    declared: list[bool] = []
    parser = expat.ParserCreate()
    # Raising aborts the parse before any entity is expanded.
    def stop(*_args: object) -> None:
        declared.append(True)
        raise ValueError("DTD")

    parser.StartDoctypeDeclHandler = stop
    try:
        parser.Parse(xml, True)
    except (ValueError, expat.ExpatError):
        pass
    return bool(declared)


def _docx_text(data: bytes) -> str:
    unreadable = reject(422, "UNREADABLE_DOCUMENT", "The DOCX file could not be read.")
    try:
        with zipfile.ZipFile(BytesIO(data)) as archive:
            if archive.getinfo("word/document.xml").file_size > _MAX_XML_BYTES:
                raise reject(413, "DOCUMENT_TOO_LARGE", "The document text is too large.")
            xml = archive.read("word/document.xml")
        if _has_doctype(xml):
            raise unreadable
        root = ElementTree.fromstring(xml)
    except (zipfile.BadZipFile, KeyError, ElementTree.ParseError, RuntimeError, NotImplementedError) as exc:
        raise unreadable from exc
    paragraphs: list[str] = []
    for paragraph in root.iter(f"{_W}p"):
        parts: list[str] = []
        for node in paragraph.iter():
            if node.tag == f"{_W}t":
                parts.append(node.text or "")
            elif node.tag == f"{_W}tab":
                parts.append("\t")
            elif node.tag == f"{_W}br":
                parts.append("\f" if node.get(f"{_W}type") == "page" else "\n")
        paragraphs.append("".join(parts))
    return "\n".join(paragraphs)


def extension_of(filename: str) -> str:
    """The lower-case extension if it is one we read, otherwise an empty string."""
    name = filename.lower()
    extension = name.rsplit(".", 1)[-1] if "." in name else ""
    return extension if extension in _CONTENT_TYPES else ""


def content_type_of(extension: str) -> str:
    return _CONTENT_TYPES[extension]


def _pdf_text(data: bytes) -> str:
    """Text per page of a PDF with a text layer. A scanned PDF has no text layer and is refused, not guessed at."""
    unreadable = reject(422, "UNREADABLE_DOCUMENT", "The PDF file could not be read.")
    if not data.startswith(b"%PDF-"):
        raise unreadable
    try:
        reader = PdfReader(BytesIO(data))
        if reader.is_encrypted:
            raise unreadable
        if len(reader.pages) > MAX_PDF_PAGES:
            raise reject(413, "DOCUMENT_TOO_LARGE", f"The PDF has more than {MAX_PDF_PAGES} pages.")
        # A stray form feed inside a page would split it in two, so it becomes a space.
        pages = [(page.extract_text() or "").replace("\f", " ") for page in reader.pages]
    except HTTPException:
        raise
    except Exception as exc:  # pypdf raises many types on malformed input; every one means "unreadable".
        raise unreadable from exc
    if not any(page.strip() for page in pages):
        raise reject(422, "SCANNED_PDF", "scanned PDF, no text layer: not supported")
    return "\f".join(pages)


def extract_text(filename: str, data: bytes) -> str:
    """Document text with pages separated by form feeds; only explicit page breaks count as pages."""
    if len(data) > MAX_UPLOAD_BYTES:
        raise reject(413, "DOCUMENT_TOO_LARGE", "The file is larger than 4 MB.")
    extension = extension_of(filename)
    if extension == "pdf":
        text = _pdf_text(data)
    elif extension == "docx":
        text = _docx_text(data)
    elif extension == "txt":
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252", errors="replace")
    else:
        raise reject(415, "UNSUPPORTED_DOCUMENT", "Only PDF, DOCX and TXT files can be read.")
    text = text.replace("\x00", "").replace("\r\n", "\n")
    if not text.strip():
        raise reject(422, "EMPTY_DOCUMENT", "No text was found in the file.")
    if len(text) > MAX_TEXT_CHARS:
        raise reject(413, "DOCUMENT_TOO_LARGE", "The document has more than 100,000 characters of text.")
    return text


def text_pages(text: str) -> dict[int, str]:
    return {number: page for number, page in enumerate(text.split("\f"), start=1) if page.strip()}
