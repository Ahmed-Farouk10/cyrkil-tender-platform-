"""Text of user-uploaded tender documents (PDF, DOCX, TXT, PNG and JPG), with pages separated by form feeds.

Pages with no text layer, and images, are read by OCR (RapidOCR, ONNX models shipped in the wheel: no network,
no LLM). OCR text is marked as such so everything read from it stays NEEDS_REVIEW.
"""

import logging
import threading
import time
import zipfile
from io import BytesIO
from typing import Any, NamedTuple
from xml.etree import ElementTree
from xml.parsers import expat

import pypdfium2 as pdfium
from fastapi import HTTPException
from PIL import Image
from pypdf import PdfReader

MAX_UPLOAD_BYTES = 4 * 1024 * 1024  # direct upload through the Vercel function
MAX_STORAGE_UPLOAD_BYTES = 50 * 1024 * 1024  # uploaded straight to R2, then read here
MAX_TEXT_CHARS = 100_000
MAX_PDF_PAGES = 500
MAX_OCR_PAGES = 20
OCR_TIME_LIMIT_SECONDS = 60.0
OCR_DPI = 200
MAX_IMAGE_PIXELS = 20_000_000
TEXT_SOURCE = "TEXT"
OCR_SOURCE = "OCR"
_MAX_XML_BYTES = 20 * 1024 * 1024
_CONTENT_TYPES = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "txt": "text/plain; charset=utf-8",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
}
_IMAGE_SIGNATURES = {"png": b"\x89PNG\r\n\x1a\n", "jpg": b"\xff\xd8\xff", "jpeg": b"\xff\xd8\xff"}
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_ocr_lock = threading.Lock()
_ocr_engine: Any = None


class Extraction(NamedTuple):
    text: str
    source: str  # TEXT, or OCR when any part of the text was read by OCR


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


def _check_time(started: float) -> None:
    if time.monotonic() - started >= OCR_TIME_LIMIT_SECONDS:
        raise reject(422, "OCR_TIMEOUT", "Reading the scanned document took longer than 60 seconds.")


def _ocr_lines(image: Image.Image) -> str:
    """The recognised lines of one page, top to bottom, one per line. Models load on first use."""
    global _ocr_engine
    with _ocr_lock:
        if _ocr_engine is None:
            try:
                from rapidocr_onnxruntime import (
                    RapidOCR,  # heavy import: only when a scan arrives
                )

                _ocr_engine = RapidOCR()
            except Exception as exc:  # a missing system library is the server's fault, not the file's
                logging.getLogger("cyrkil.ocr").exception("ocr_engine_unavailable")
                raise reject(503, "OCR_UNAVAILABLE", "The OCR reader is not available on this server.") from exc
        result, _ = _ocr_engine(image.convert("RGB"))
    return "\n".join(str(line[1]).strip() for line in result or [] if str(line[1]).strip())


def _pdf_pages(data: bytes, started: float) -> tuple[list[str], bool]:
    """Text per page of a PDF; a page with no text layer is rendered at OCR_DPI and read. Returns (pages, any OCR)."""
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
    scanned = [number for number, text in enumerate(pages) if not text.strip()]
    if not scanned:
        return pages, False
    if len(scanned) > MAX_OCR_PAGES:
        raise reject(
            413, "DOCUMENT_TOO_MANY_PAGES",
            f"The scanned document has more than {MAX_OCR_PAGES} pages with no text.",
        )
    try:
        rendered = pdfium.PdfDocument(data)
    except Exception as exc:
        raise unreadable from exc
    try:
        for number in scanned:
            _check_time(started)
            pages[number] = _ocr_lines(rendered[number].render(scale=OCR_DPI / 72).to_pil())
    except HTTPException:
        raise
    except Exception as exc:  # the OCR engine and the renderer raise their own types
        raise unreadable from exc
    finally:
        rendered.close()
    return pages, True


def _image_text(data: bytes, extension: str, started: float) -> str:
    unreadable = reject(422, "UNREADABLE_DOCUMENT", "The image file could not be read.")
    if not data.startswith(_IMAGE_SIGNATURES[extension]):
        raise unreadable
    try:
        picture = Image.open(BytesIO(data))
        if picture.width * picture.height > MAX_IMAGE_PIXELS:
            raise reject(413, "DOCUMENT_TOO_LARGE", "The image is too large to read.")
        picture = picture.convert("RGB")
    except HTTPException:
        raise
    except Exception as exc:  # Pillow raises many types on damaged images; every one means "unreadable".
        raise unreadable from exc
    _check_time(started)
    return _ocr_lines(picture)


def extract_document(filename: str, data: bytes, max_bytes: int = MAX_UPLOAD_BYTES) -> Extraction:
    """Document text with pages separated by form feeds; only explicit page breaks count as pages.

    Slow when the document is a scan: call it from a worker thread, not the event loop.
    """
    if len(data) > max_bytes:
        raise reject(413, "DOCUMENT_TOO_LARGE", f"The file is larger than {max_bytes // (1024 * 1024)} MB.")
    started = time.monotonic()
    extension = extension_of(filename)
    source = TEXT_SOURCE
    if extension == "pdf":
        pages, used_ocr = _pdf_pages(data, started)
        text = "\f".join(pages)
        source = OCR_SOURCE if used_ocr else TEXT_SOURCE
    elif extension == "docx":
        text = _docx_text(data)
    elif extension == "txt":
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252", errors="replace")
    elif extension in _IMAGE_SIGNATURES:
        text = _image_text(data, extension, started)
        source = OCR_SOURCE
    else:
        raise reject(415, "UNSUPPORTED_DOCUMENT", "Only PDF, DOCX, TXT, PNG and JPG files can be read.")
    text = text.replace("\x00", "").replace("\r\n", "\n")
    if not text.strip():
        raise reject(422, "EMPTY_DOCUMENT", "No text was found in the file.")
    if len(text) > MAX_TEXT_CHARS:
        raise reject(413, "DOCUMENT_TOO_LARGE", "The document has more than 100,000 characters of text.")
    return Extraction(text, source)


def extract_text(filename: str, data: bytes) -> str:
    return extract_document(filename, data).text


def text_pages(text: str) -> dict[int, str]:
    return {number: page for number, page in enumerate(text.split("\f"), start=1) if page.strip()}
