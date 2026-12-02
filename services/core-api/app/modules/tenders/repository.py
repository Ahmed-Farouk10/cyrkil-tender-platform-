"""Data access repository for tender full-text and multi-field search under tenant RLS."""

from typing import Any
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db.models import BoqItem, Tender, TenderClause, TenderVersion
from app.db.rls import set_tenant_context

_ALL_TENDERS_SENTINELS = {"all", "**", "tenders"}


class TenderRepository:
    """Repository for querying tenders, versions, and clauses."""

    async def search_tenders(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        query: str,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        """Search tenders, clauses, and BOQ items via FTS + multi-field ILIKE under RLS."""
        await set_tenant_context(session, tenant_id)

        clean = query.strip()
        tokens = [tok for tok in clean.split() if tok][:6]
        is_all = clean.lower() in _ALL_TENDERS_SENTINELS

        stmt = (
            select(Tender)
            .join(TenderVersion, TenderVersion.tender_id == Tender.id)
            .outerjoin(TenderClause, TenderClause.tender_version_id == TenderVersion.id)
            .outerjoin(BoqItem, BoqItem.tender_version_id == TenderVersion.id)
            .where(Tender.tenant_id == tenant_id)
        )

        if not is_all:
            ts_query = func.plainto_tsquery("simple", clean)
            title_tsv = func.to_tsvector("simple", Tender.title)
            clause_tsv = getattr(
                TenderClause,
                "search_tsv",
                func.to_tsvector("simple", TenderClause.requirement_text),
            )
            fts_match = or_(
                title_tsv.op("@@")(ts_query),
                clause_tsv.op("@@")(ts_query),
            )

            token_conditions = []
            for tok in tokens:
                pattern = f"%{tok}%"
                token_conditions.append(
                    or_(
                        Tender.title.ilike(pattern),
                        Tender.external_ref.ilike(pattern),
                        Tender.source_portal.ilike(pattern),
                        Tender.buyer_name.ilike(pattern),
                        Tender.buyer_country.ilike(pattern),
                        Tender.sector_code.ilike(pattern),
                        TenderClause.clause_ref.ilike(pattern),
                        TenderClause.category.ilike(pattern),
                        TenderClause.requirement_text.ilike(pattern),
                        TenderClause.verbatim_quote.ilike(pattern),
                        BoqItem.description.ilike(pattern),
                        BoqItem.hs_code.ilike(pattern),
                        BoqItem.cpv_code.ilike(pattern),
                        BoqItem.item_code.ilike(pattern),
                    )
                )

            token_ilike_match = and_(*token_conditions) if token_conditions else fts_match
            stmt = stmt.where(or_(fts_match, token_ilike_match))

        stmt = stmt.distinct().limit(limit)

        if hasattr(Tender, "versions"):
            versions_opt = selectinload(getattr(Tender, "versions"))
            if hasattr(TenderVersion, "clauses"):
                versions_opt = versions_opt.selectinload(getattr(TenderVersion, "clauses"))
            stmt = stmt.options(versions_opt)

        tenders = (await session.execute(stmt)).scalars().all()
        lower_tokens = [tok.lower() for tok in tokens]
        results: list[dict[str, Any]] = []
        for tender in tenders:
            versions = sorted(
                getattr(tender, "versions", []),
                key=lambda v: getattr(v, "version_number", 0),
                reverse=True,
            )
            seen_clause_ids: set[UUID] = set()
            matched_clauses: list[dict[str, Any]] = []
            other_clauses: list[dict[str, Any]] = []
            for ver in versions:
                for clause in getattr(ver, "clauses", []):
                    if clause.id in seen_clause_ids:
                        continue
                    seen_clause_ids.add(clause.id)
                    clause_dict = {
                        "id": clause.id,
                        "clause_ref": clause.clause_ref,
                        "page_number": clause.page_number,
                        "category": clause.category,
                        "requirement_text": clause.requirement_text,
                        "verification_status": clause.verification_status,
                    }
                    haystack = (
                        f"{clause.clause_ref} {clause.category} {clause.requirement_text} "
                        f"{getattr(clause, 'verbatim_quote', '')}"
                    ).lower()
                    if not is_all and any(tok in haystack for tok in lower_tokens):
                        matched_clauses.append(clause_dict)
                    else:
                        other_clauses.append(clause_dict)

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
                    "matching_clauses": matched_clauses + other_clauses,
                }
            )
        return results
