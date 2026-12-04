"""SQL for document passages, retrieval, the daily AI usage, and the answer cache. No rules here."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import (
    AiUsageDaily,
    AuditLog,
    DocumentChunk,
    QaAnswerCache,
    Tender,
    TenderDocument,
    TenderVersion,
)
from app.modules.document_qa.chunking import Chunk


@dataclass(frozen=True)
class Candidate:
    """A passage returned by a retrieval method. `rank` is the full-text rank; zero for the semantic search."""

    id: UUID
    document_id: UUID
    document_name: str
    page: int
    clause_ref: str | None
    text: str
    rank: float


def _candidate(row) -> Candidate:  # row: a mapping row from one of the retrieval queries
    return Candidate(
        id=row["id"],
        document_id=row["document_id"],
        document_name=row["document_name"],
        page=row["page"],
        clause_ref=row["clause_ref"],
        text=row["text"],
        rank=float(row["rank"]),
    )


# Both queries are tenant- and version-scoped; row-level security applies on top of the explicit filter.
_LEXICAL_SQL = text(
    """
    SELECT c.id, c.document_id, d.filename AS document_name, c.page, c.clause_ref, c.text,
           ts_rank(c.search_tsv, query) AS rank
    FROM document_chunks c
    JOIN tender_documents d ON d.id = c.document_id
    CROSS JOIN to_tsquery('simple', :query) AS query
    WHERE c.tenant_id = :tenant_id AND c.tender_version_id = :version_id AND c.search_tsv @@ query
    ORDER BY rank DESC, c.page
    LIMIT :limit
    """
)

_SEMANTIC_SQL = text(
    """
    SELECT c.id, c.document_id, d.filename AS document_name, c.page, c.clause_ref, c.text,
           0.0 AS rank
    FROM document_chunks c
    JOIN tender_documents d ON d.id = c.document_id
    WHERE c.tenant_id = :tenant_id AND c.tender_version_id = :version_id AND c.embedding IS NOT NULL
    ORDER BY c.embedding <=> CAST(:vector AS vector)
    LIMIT :limit
    """
)

ACCOUNT_SCOPE = "ACCOUNT"


class DocumentQaRepository:
    async def get_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender | None:
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_version(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, version_id: UUID
    ) -> TenderVersion | None:
        stmt = select(TenderVersion).where(
            TenderVersion.tenant_id == tenant_id,
            TenderVersion.tender_id == tender_id,
            TenderVersion.id == version_id,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_document(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, document_id: UUID
    ) -> TenderDocument | None:
        stmt = (
            select(TenderDocument)
            .join(TenderVersion, TenderVersion.id == TenderDocument.tender_version_id)
            .where(
                TenderDocument.tenant_id == tenant_id,
                TenderDocument.id == document_id,
                TenderVersion.tender_id == tender_id,
            )
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def documents_of_version(
        self, session: AsyncSession, tenant_id: UUID, version_id: UUID
    ) -> Sequence[TenderDocument]:
        stmt = (
            select(TenderDocument)
            .where(TenderDocument.tenant_id == tenant_id, TenderDocument.tender_version_id == version_id)
            .order_by(TenderDocument.filename)
        )
        return list((await session.execute(stmt)).scalars())

    async def chunks_of_document(
        self, session: AsyncSession, tenant_id: UUID, document_id: UUID
    ) -> Sequence[DocumentChunk]:
        stmt = (
            select(DocumentChunk)
            .where(DocumentChunk.tenant_id == tenant_id, DocumentChunk.document_id == document_id)
            .order_by(DocumentChunk.chunk_index)
        )
        return list((await session.execute(stmt)).scalars())

    async def chunks_missing_embedding(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, limit: int
    ) -> Sequence[DocumentChunk]:
        """Passages of one tender with no embedding yet, in a stable order so a resumed run picks up where it stopped."""
        stmt = (
            select(DocumentChunk)
            .join(TenderVersion, TenderVersion.id == DocumentChunk.tender_version_id)
            .where(
                DocumentChunk.tenant_id == tenant_id,
                TenderVersion.tender_id == tender_id,
                DocumentChunk.embedding.is_(None),
            )
            .order_by(DocumentChunk.document_id, DocumentChunk.chunk_index)
            .limit(limit)
        )
        return list((await session.execute(stmt)).scalars())

    def add_chunks(
        self, session: AsyncSession, tenant_id: UUID, document: TenderDocument, passages: Sequence[Chunk]
    ) -> list[DocumentChunk]:
        rows = [
            DocumentChunk(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_version_id=document.tender_version_id,
                document_id=document.id,
                chunk_index=passage.index,
                page=passage.page,
                clause_ref=passage.clause_ref,
                text=passage.text,
                embedding=None,
            )
            for passage in passages
        ]
        session.add_all(rows)
        return rows

    async def lexical_candidates(
        self, session: AsyncSession, tenant_id: UUID, version_id: UUID, query: str, limit: int
    ) -> list[Candidate]:
        """Passages of one version that contain a query word, best full-text rank first."""
        params = {"query": query, "tenant_id": tenant_id, "version_id": version_id, "limit": limit}
        rows = (await session.execute(_LEXICAL_SQL, params)).mappings()
        return [_candidate(row) for row in rows]

    async def semantic_candidates(
        self, session: AsyncSession, tenant_id: UUID, version_id: UUID, vector: list[float], limit: int
    ) -> list[Candidate]:
        """Passages of one version nearest the question by cosine distance. Unembedded chunks are not candidates."""
        literal = "[" + ",".join(repr(float(x)) for x in vector) + "]"
        params = {"tenant_id": tenant_id, "version_id": version_id, "vector": literal, "limit": limit}
        rows = (await session.execute(_SEMANTIC_SQL, params)).mappings()
        return [_candidate(row) for row in rows]

    async def usage_today(self, session: AsyncSession, tenant_id: UUID, day: date) -> tuple[tuple[int, int], tuple[int, int]]:
        """(neurons, calls) for the account and for this tenant on one UTC day."""
        stmt = select(AiUsageDaily).where(
            AiUsageDaily.day == day, AiUsageDaily.scope.in_([ACCOUNT_SCOPE, str(tenant_id)])
        )
        rows = {row.scope: (int(row.neurons), int(row.calls)) for row in (await session.execute(stmt)).scalars()}
        return rows.get(ACCOUNT_SCOPE, (0, 0)), rows.get(str(tenant_id), (0, 0))

    async def add_usage(self, session: AsyncSession, tenant_id: UUID, day: date, neurons: int, calls: int) -> None:
        """Adds to the account row and to the tenant's row, in the active transaction. Atomic per row."""
        for scope, row_tenant in ((ACCOUNT_SCOPE, None), (str(tenant_id), tenant_id)):
            stmt = pg_insert(AiUsageDaily).values(
                day=day, scope=scope, tenant_id=row_tenant, neurons=neurons, calls=calls
            )
            stmt = stmt.on_conflict_do_update(
                index_elements=[AiUsageDaily.day, AiUsageDaily.scope],
                set_={
                    "neurons": AiUsageDaily.neurons + stmt.excluded.neurons,
                    "calls": AiUsageDaily.calls + stmt.excluded.calls,
                },
            )
            await session.execute(stmt)

    async def corpus_fingerprint(self, session: AsyncSession, tenant_id: UUID, version_id: UUID) -> str:
        """A digest of the passages of a version and of which are embedded. A cached answer holds only for the corpus
        it was made from: a changed, re-indexed or newly embedded document must miss the cache."""
        stmt = text(
            "SELECT coalesce(md5(string_agg(id::text || ':' || md5(text) || ':' || (embedding IS NOT NULL)::text, ','"
            " ORDER BY id)), 'empty') FROM document_chunks WHERE tenant_id = :t AND tender_version_id = :v"
        )
        return (await session.execute(stmt, {"t": tenant_id, "v": version_id})).scalar_one()

    async def cached_answer(
        self, session: AsyncSession, tenant_id: UUID, version_id: UUID, question_key: str
    ) -> dict[str, Any] | None:
        stmt = select(QaAnswerCache.answer_json).where(
            QaAnswerCache.tenant_id == tenant_id,
            QaAnswerCache.tender_version_id == version_id,
            QaAnswerCache.question_key == question_key,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def store_cached_answer(
        self, session: AsyncSession, tenant_id: UUID, version_id: UUID, question_key: str, body: dict[str, Any]
    ) -> None:
        stmt = pg_insert(QaAnswerCache).values(
            id=uuid4(), tenant_id=tenant_id, tender_version_id=version_id, question_key=question_key, answer_json=body
        )
        await session.execute(stmt.on_conflict_do_nothing(constraint="uq_qa_answer_cache_key"))

    async def audit_entry(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, action: str, entity_id: UUID
    ) -> AuditLog | None:
        stmt = select(AuditLog).where(
            AuditLog.tenant_id == tenant_id,
            AuditLog.tender_id == tender_id,
            AuditLog.action == action,
            AuditLog.entity_id == entity_id,
        )
        return (await session.execute(stmt)).scalars().first()
