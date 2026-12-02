"""Business logic and DTOs for tender search."""

from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.tenders.repository import TenderRepository


class TenderClauseSearchHit(BaseModel):
    """Clause summary returned within a tender search hit."""

    id: UUID
    clause_ref: str
    page_number: int
    category: str
    requirement_text: str
    verification_status: str


class TenderSearchItem(BaseModel):
    """Tender search result item."""

    id: UUID
    external_ref: str
    source_portal: str
    title: str
    buyer_name: str
    buyer_country: str
    sector_code: str
    status: str
    is_simulated_seed: bool
    seed_badge: str | None = None
    matching_clauses: list[TenderClauseSearchHit] = Field(default_factory=list)


class TenderSearchResponse(BaseModel):
    """Typed response envelope for tender search."""

    query: str
    total: int
    items: list[TenderSearchItem]


class TenderService:
    """Service layer validating inputs and delegating to TenderRepository."""

    def __init__(self, repository: TenderRepository | None = None) -> None:
        self._repository = repository or TenderRepository()

    async def search_tenders(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        query: str,
        limit: int = 20,
    ) -> TenderSearchResponse:
        """Validate search query and return matching tenders for the tenant."""
        clean_query = query.strip()
        if len(clean_query) < 2:
            raise HTTPException(
                status_code=422,
                detail="Search query 'q' must be at least 2 non-whitespace characters.",
            )

        safe_limit = max(1, min(limit, 100))
        rows = await self._repository.search_tenders(
            session=session,
            tenant_id=tenant_id,
            query=clean_query,
            limit=safe_limit,
        )
        items = [TenderSearchItem.model_validate(row) for row in rows]
        return TenderSearchResponse(query=clean_query, total=len(items), items=items)
