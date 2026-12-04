"""SQL for document passages and retrieval. No rules here."""

from collections.abc import Sequence
from dataclasses import dataclass
from uuid import UUID, uuid4

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import AuditLog, DocumentChunk, Tender, TenderDocument, TenderVersion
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
