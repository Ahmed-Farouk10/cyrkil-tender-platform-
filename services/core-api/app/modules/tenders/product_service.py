"""Product-first search: deterministic reading of a product name or HS code."""

import re
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.tenders.product_repository import ProductRepository
from app.modules.tenders.sectors import sector_for_hs, sector_from_text


class ProductTenderItem(BaseModel):
    """An imported tender asking for the product, and why it matched."""

    id: UUID
    external_ref: str
    source_portal: str
    title: str
    buyer_name: str
    buyer_country: str
    notice_status: str
    is_simulated_seed: bool
    closing_at_utc: datetime | None = None
    official_source_url: str | None = None
    matched_on: list[Literal["HS", "CPV", "TEXT"]]
    hs_codes: list[str]


class ProductSupplierItem(BaseModel):
    """A supplier evaluated against a BoQ line carrying a matching HS code."""

    id: UUID
    legal_name: str
    supplier_role: str
    origin_country: str
    sanctions_screening_status: str
    # True when every matching record comes from the simulated trial seed.
    is_simulated_seed: bool
    hs_codes: list[str]


class ProductSearchResponse(BaseModel):
    """What the platform's own records say about a product, as of `as_of`."""

    query: str
    hs_code: str | None = None
    sector_id: str | None = None
    as_of: datetime
    tenders: list[ProductTenderItem]
    suppliers: list[ProductSupplierItem]


def read_product(query: str) -> tuple[str | None, str | None, str | None]:
    """(hs_code digits, name text, sector id); digits with dots or spaces are an HS code."""
    clean = " ".join(query.split())
    if re.fullmatch(r"[\d. ]+", clean):
        digits = re.sub(r"\D", "", clean)
        if not 2 <= len(digits) <= 10:
            raise HTTPException(status_code=422, detail="An HS code has 2 to 10 digits.")
        return digits, None, sector_for_hs(digits)
    if len(clean) < 2:
        raise HTTPException(status_code=422, detail="Enter a product name or an HS code.")
    return None, clean, sector_from_text(clean)


class ProductService:
    def __init__(self, repository: ProductRepository | None = None) -> None:
        self._repository = repository or ProductRepository()

    async def search(self, session: AsyncSession, tenant_id: UUID, query: str) -> ProductSearchResponse:
        hs_code, text, sector = read_product(query)
        tenders: dict[UUID, ProductTenderItem] = {}
        for tender, closing, url, boq_hs, *flags in await self._repository.demand(
            session, tenant_id, hs_code, text, sector
        ):
            item = tenders.get(tender.id)
            if item is None:
                item = tenders[tender.id] = ProductTenderItem(
                    id=tender.id,
                    external_ref=tender.external_ref,
                    source_portal=tender.source_portal,
                    title=tender.title,
                    buyer_name=tender.buyer_name,
                    buyer_country=tender.buyer_country,
                    notice_status=tender.notice_status,
                    is_simulated_seed=tender.is_simulated_seed,
                    closing_at_utc=closing,
                    official_source_url=url,
                    matched_on=[],
                    hs_codes=[],
                )
            for reason, matched in zip(("HS", "CPV", "TEXT"), flags):
                if matched and reason not in item.matched_on:
                    item.matched_on.append(reason)
            if boq_hs and boq_hs not in item.hs_codes:
                item.hs_codes.append(boq_hs)

        suppliers: dict[UUID, ProductSupplierItem] = {}
        for supplier, boq_hs, simulated in await self._repository.supply(session, tenant_id, hs_code, text):
            item = suppliers.get(supplier.id)
            if item is None:
                item = suppliers[supplier.id] = ProductSupplierItem(
                    id=supplier.id,
                    legal_name=supplier.legal_name,
                    supplier_role=supplier.supplier_role,
                    origin_country=supplier.origin_country,
                    sanctions_screening_status=supplier.sanctions_screening_status,
                    is_simulated_seed=True,
                    hs_codes=[],
                )
            item.is_simulated_seed = item.is_simulated_seed and simulated
            if boq_hs not in item.hs_codes:
                item.hs_codes.append(boq_hs)

        return ProductSearchResponse(
            query=" ".join(query.split()),
            hs_code=hs_code,
            sector_id=sector,
            as_of=datetime.now(UTC),
            tenders=list(tenders.values())[:50],
            suppliers=list(suppliers.values())[:50],
        )
