"""Text of user-uploaded tender documents (DOCX and TXT). No PDF reader is installed."""

from io import BytesIO
from xml.etree import ElementTree
from xml.parsers import expat
import zipfile

from fastapi import HTTPException

MAX_UPLOAD_BYTES = 2 * 1024 * 1024
MAX_TEXT_CHARS = 100_000
_MAX_XML_BYTES = 20 * 1024 * 1024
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


def extract_text(filename: str, data: bytes) -> str:
    """Document text with pages separated by form feeds; only explicit page breaks count as pages."""
    if len(data) > MAX_UPLOAD_BYTES:
        raise reject(413, "DOCUMENT_TOO_LARGE", "The file is larger than 2 MB.")
    name = filename.lower()
    if name.endswith(".docx"):
        text = _docx_text(data)
    elif name.endswith(".txt"):
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252", errors="replace")
    else:
        raise reject(415, "UNSUPPORTED_DOCUMENT", "Only DOCX and TXT files can be read. PDF is not supported yet.")
    text = text.replace("\x00", "").replace("\r\n", "\n")
    if not text.strip():
        raise reject(422, "EMPTY_DOCUMENT", "No text was found in the file.")
    if len(text) > MAX_TEXT_CHARS:
        raise reject(413, "DOCUMENT_TOO_LARGE", "The document has more than 100,000 characters of text.")
    return text


def text_pages(text: str) -> dict[int, str]:
    return {number: page for number, page in enumerate(text.split("\f"), start=1) if page.strip()}
