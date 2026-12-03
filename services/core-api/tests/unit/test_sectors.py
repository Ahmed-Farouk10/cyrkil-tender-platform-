"""Sector taxonomy and product reading."""

import pytest
from fastapi import HTTPException

from app.modules.tenders.product_service import read_product
from app.modules.tenders.sectors import SECTORS, cpv_prefixes_for_sector, sector_for_cpv, sector_from_text
from app.modules.tenders.service import build_filters


def test_taxonomy_lookups() -> None:
    assert len(SECTORS) == 42
    assert sector_for_cpv("24440000") == "fertilisers"
    assert sector_for_cpv("24000000-4") == "chemicals"
    assert sector_for_cpv("RFB") is None
    assert cpv_prefixes_for_sector("fertilisers") == ("2441", "2442", "2443", "2444")
    assert sector_for_cpv("24455000") == "chemicals"
    assert sector_from_text("Achat d'engrais") == "fertilisers"
    assert sector_from_text("توريد الأسمدة") == "fertilisers"
    assert sector_from_text("water pumps") == "industrial-machinery"
    assert sector_from_text("nothing to see") is None


def test_product_is_read_as_hs_or_name() -> None:
    assert read_product("8413.70") == ("841370", None, "industrial-machinery")
    assert read_product(" fertiliser ") == (None, "fertiliser", "fertilisers")
    with pytest.raises(HTTPException):
        read_product("1")


def test_filters_reject_unknown_values() -> None:
    assert build_filters(country="ke, NG,ALL").countries == ("KE", "NG")
    for bad in ({"sector": "nope"}, {"country": "Kenya"}):
        with pytest.raises(HTTPException):
            build_filters(**bad)
