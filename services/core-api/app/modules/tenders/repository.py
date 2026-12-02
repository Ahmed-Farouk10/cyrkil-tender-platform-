"""Data access repository for tender full-text search under tenant RLS."""

from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db.models import Tender, TenderClause, TenderVersion
from app.db.rls import set_tenant_context


class TenderRepository:
    """Repository for querying tenders, versions, and clauses."""

    async def search_tenders(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        query: str,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        """Search tenders and clauses via PostgreSQL FTS under transaction-scoped RLS."""
        await set_tenant_context(session, tenant_id)

        ts_query = func.plainto_tsquery("simple", query)
        title_tsv = func.to_tsvector("simple", Tender.title)
        clause_tsv = getattr(
            TenderClause,
            "search_tsv",
            func.to_tsvector("simple", TenderClause.requirement_text),
        )

        stmt = (
            select(Tender)
            .join(TenderVersion, TenderVersion.tender_id == Tender.id)
            .outerjoin(TenderClause, TenderClause.tender_version_id == TenderVersion.id)
            .where(
                Tender.tenant_id == tenant_id,
                or_(
                    title_tsv.op("@@")(ts_query),
                    clause_tsv.op("@@")(ts_query),
                ),
            )
            .distinct()
            .limit(limit)
        )

        if hasattr(Tender, "versions"):
            versions_opt = selectinload(getattr(Tender, "versions"))
            if hasattr(TenderVersion, "clauses"):
                versions_opt = versions_opt.selectinload(getattr(TenderVersion, "clauses"))
            stmt = stmt.options(versions_opt)

        tenders = (await session.execute(stmt)).scalars().all()
        results: list[dict[str, Any]] = []
        for tender in tenders:
            versions = getattr(tender, "versions", [])
            clauses_out: list[dict[str, Any]] = []
            for ver in versions:
                for clause in getattr(ver, "clauses", []):
                    clauses_out.append(
                        {
                            "id": clause.id,
                            "clause_ref": clause.clause_ref,
                            "page_number": clause.page_number,
                            "category": clause.category,
                            "requirement_text": clause.requirement_text,
                            "verification_status": clause.verification_status,
                        }
                    )
            results.append(
                {
                    "id": tender.id,
                    "external_ref": tender.external_ref,
                    "source_portal": tender.source_portal,
                    "title": tender.title,
                    "buyer_name": tender.buyer_name,
                    "buyer_country": tender.buyer_country,
                    "sector_code": tender.sector_code,
                    "status": tender.status,
                    "is_simulated_seed": tender.is_simulated_seed,
                    "seed_badge": tender.seed_badge,
                    "matching_clauses": clauses_out,
                }
            )
        return results
