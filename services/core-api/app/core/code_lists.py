"""Official reference checks for codes the platform stores: CPV 2008 (EU) and the HS six-digit structure (WCO).

CPV: the 9,454 codes of CPV 2008 from the EU Publications Office, shipped in reference/cpv_2008.json (source and
retrieval date are in that file). HS: only the structure is checked (chapters 01-97, chapter 77 reserved); the
6-digit subheading list is not shipped (shortcut: add it when HS codes must be verified, not just well formed).
"""

from functools import lru_cache
import json
from pathlib import Path
import re
from typing import Literal

_CPV_FILE = Path(__file__).resolve().parent.parent / "reference" / "cpv_2008.json"
_CPV_FORMAT = re.compile(r"^(\d{8})(?:-\d)?$")
_HS_DIGITS = re.compile(r"^\d{6}$")

CpvStatus = Literal["OFFICIAL_CPV_2008", "NOT_IN_OFFICIAL_LIST", "INVALID_FORMAT"]
HsStatus = Literal["VALID_STRUCTURE", "INVALID_FORMAT"]


@lru_cache(maxsize=1)
def _cpv_codes() -> frozenset[str]:
    return frozenset(json.loads(_CPV_FILE.read_text(encoding="utf-8"))["codes"])


def official_cpv_count() -> int:
    return len(_cpv_codes())


def cpv_status(code: str | None) -> CpvStatus:
    """Whether a CPV code (8 digits, optional -check digit) is in the official CPV 2008 list."""
    match = _CPV_FORMAT.match((code or "").strip())
    if match is None:
        return "INVALID_FORMAT"
    return "OFFICIAL_CPV_2008" if match.group(1) in _cpv_codes() else "NOT_IN_OFFICIAL_LIST"


def hs_status(code: str | None) -> HsStatus:
    """Whether an HS code has the six-digit nomenclature structure (with or without the dot)."""
    digits = (code or "").strip().replace(".", "")
    if not _HS_DIGITS.match(digits):
        return "INVALID_FORMAT"
    chapter = int(digits[:2])
    return "VALID_STRUCTURE" if 1 <= chapter <= 97 and chapter != 77 else "INVALID_FORMAT"
