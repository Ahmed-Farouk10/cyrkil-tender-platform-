"""Builds scanned fixtures for OCR tests: the words are drawn as pixels, so the files have no text layer."""

from io import BytesIO

from PIL import Image, ImageDraw, ImageFont


def _page(line: str) -> Image.Image:
    image = Image.new("RGB", (1654, 1000), "white")  # an A4 page at 200 DPI, roughly
    ImageDraw.Draw(image).text((80, 120), line, fill="black", font=ImageFont.load_default(size=40))
    return image


def scanned_png(line: str) -> bytes:
    out = BytesIO()
    _page(line).save(out, "PNG")
    return out.getvalue()


def scanned_jpeg(line: str) -> bytes:
    out = BytesIO()
    _page(line).save(out, "JPEG")
    return out.getvalue()


def scanned_pdf(lines: list[str]) -> bytes:
    """A PDF with one image-only page per line."""
    out = BytesIO()
    pages = [_page(line) for line in lines]
    pages[0].save(out, "PDF", save_all=True, append_images=pages[1:], resolution=200.0)
    return out.getvalue()
