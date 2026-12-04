"""Bid inputs from the tender's documents: the AI proposes, verify_inputs checks each item, a person confirms each item.

Nothing here writes to the bid file. The result is stored and audited and shown beside the bid card, never fed into it.
"""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ai_client import AiWorkerClient
from app.core.idempotency import IdempotencyService
from app.db.models import BidInputExtraction, OutboxEvent, Tender
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.bid_inputs.repository import CONFIRMED_ACTION, EXTRACTED_ACTION, BidInputsRepository
from app.modules.bid_inputs.schemas import LIST_NAMES, BidInputsOut, ConfirmInputItemResponse, InputItemOut, ModelInputs
from app.modules.bid_inputs.verifier import VerifiedInputs, verify_inputs
from app.modules.document_qa.repository import Candidate, DocumentQaRepository
from app.modules.document_qa.retrieval import lexical_query, reciprocal_rank_fusion
from app.modules.document_qa.schemas import EMBEDDING_DIMENSIONS, CitationOut, SourceOut
from app.modules.document_qa.service import PROVIDER_ERRORS
from app.modules.governance.repository import GovernanceRepository

# One fixed query per list: the words a passage carries when it holds that kind of input.
LIST_QUERIES = {
    "mandatory_conditions": "shall must mandatory required",
    "evaluation_criteria": "criteria evaluation points scoring award",
    "required_forms": "form annex declaration certificate",
    "deadlines": "deadline closing days date enquiry visit",
}
# Passages taken per list from each retrieval method, and passages given to the model in all.
PER_LIST = 8
MAX_PASSAGES = 24


class BidInputsService:
    def __init__(
        self,
        repository: BidInputsRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
        ai: AiWorkerClient | None = None,
    ) -> None:
        self._repository = repository or BidInputsRepository()
        self._documents = DocumentQaRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()
        self._ai = ai or AiWorkerClient()

    async def extract(
        self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID, idempotency_key: str
    ) -> BidInputsOut:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/bid-inputs/extract"
        request_hash = self._idempotency.compute_request_hash({})
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return BidInputsOut.model_validate(cached)

        tender = await self._require_tender(session, tenant_id, tender_id)
        version_id = tender.current_version_id
        if version_id is None:
            raise HTTPException(status_code=404, detail="Tender version not found.")
        if await self._repository.count_passages(session, tenant_id, version_id) == 0:
            raise HTTPException(
                status_code=422,
                detail={"code": "NO_PASSAGES", "message": "Upload a tender document first: there is no text to read."},
            )

        passages = await self._retrieve(session, tenant_id, version_id)
        # Nothing matched any list: the model is not asked, and the result is an empty, honest extraction.
        model = await self._ask_model(passages) if passages else ModelInputs()
        if model is None:
            raise HTTPException(
                status_code=503,
                detail={"code": "AI_UNAVAILABLE", "message": "The AI service did not answer. Try again."},
            )
        verified = verify_inputs(model, {p.id: p.text for p in passages})

        row = BidInputExtraction(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_id=tender_id,
            tender_version_id=version_id,
            provider=model.provider if passages else "",
            kept_count=verified.kept,
            dropped_count=verified.dropped,
            result_json=_stored(verified, passages),
            created_by=actor_id,
            created_at=datetime.now(UTC),
        )
        self._repository.add_extraction(session, row)
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender_id,
                event_type=EXTRACTED_ACTION,
                payload_json={"extraction_id": str(row.id), "kept_count": verified.kept, "dropped_count": verified.dropped},
                status="PENDING",
            )
        )
        await self._record(
            session,
            tenant_id,
            actor_id,
            tender_id,
            EXTRACTED_ACTION,
            "bid_input_extraction",
            row.id,
            {
                "tender_version_id": str(version_id),
                "provider": row.provider,
                "kept_count": verified.kept,
                "dropped_count": verified.dropped,
                "passage_ids": [str(p.id) for p in passages],
            },
        )
        result = _out(row, {})
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def latest(self, session: AsyncSession, tenant_id: UUID, actor_id: UUID, tender_id: UUID) -> BidInputsOut | None:
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        await self._require_tender(session, tenant_id, tender_id)
        row = await self._repository.latest_extraction(session, tenant_id, tender_id)
        if row is None:
            return None
        confirmed = await self._repository.confirmations(session, tenant_id, tender_id, row.id)
        return _out(row, confirmed)

    async def confirm(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        extraction_id: UUID,
        item_key: str,
        idempotency_key: str,
    ) -> ConfirmInputItemResponse:
        """A person confirms one proposed item. Audited once; an item confirmed twice is refused."""
        endpoint = f"POST:/api/v1/tenders/{tender_id}/bid-inputs/{extraction_id}/items/{item_key}/confirm"
        request_hash = self._idempotency.compute_request_hash({})
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return ConfirmInputItemResponse.model_validate(cached)

        await self._require_tender(session, tenant_id, tender_id)
        row = await self._repository.get_extraction(session, tenant_id, tender_id, extraction_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Extraction not found on this tender.")
        keys = {item["item_key"] for name in LIST_NAMES for item in row.result_json.get(name, [])}
        if item_key not in keys:
            raise HTTPException(status_code=404, detail="Item not found in this extraction.")
        if item_key in await self._repository.confirmations(session, tenant_id, tender_id, extraction_id):
            raise HTTPException(status_code=409, detail="This item is already confirmed.")

        result = ConfirmInputItemResponse(extraction_id=extraction_id, item_key=item_key, confirmed_by=actor_id)
        await self._record(
            session, tenant_id, actor_id, tender_id, CONFIRMED_ACTION, "bid_input_extraction", extraction_id, {"item_key": item_key}
        )
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def _retrieve(self, session: AsyncSession, tenant_id: UUID, version_id: UUID) -> list[Candidate]:
        """Per list: its fixed query, by words and (when embedded) by meaning. Fused across lists, best first."""
        queries = list(LIST_QUERIES.values())
        vectors = await self._query_vectors(queries)
        rankings: list[list[UUID]] = []
        by_id: dict[UUID, Candidate] = {}
        for index, query in enumerate(queries):
            lexical = await self._documents.lexical_candidates(
                session, tenant_id, version_id, lexical_query(query), PER_LIST
            )
            semantic: list[Candidate] = []
            if vectors is not None:
                semantic = await self._documents.semantic_candidates(
                    session, tenant_id, version_id, vectors[index], PER_LIST
                )
            for candidate in [*semantic, *lexical]:
                by_id.setdefault(candidate.id, candidate)
            rankings += [[c.id for c in semantic], [c.id for c in lexical]]
        ranked = reciprocal_rank_fusion(rankings)
        return [by_id[passage_id] for passage_id, _ in ranked[:MAX_PASSAGES]]

    async def _query_vectors(self, texts: list[str]) -> list[list[float]] | None:
        """Embeddings of the fixed queries. None when the embedding service did not answer: words still search."""
        try:
            vectors = (await self._ai.embed({"texts": texts}))["vectors"]
        except PROVIDER_ERRORS:
            return None
        if len(vectors) != len(texts) or any(len(v) != EMBEDDING_DIMENSIONS for v in vectors):
            return None
        return vectors

    async def _ask_model(self, passages: list[Candidate]) -> ModelInputs | None:
        """The proposed items from the passages, or None when the worker did not answer usable JSON."""
        payload = {
            "passages": [
                {"chunk_id": str(p.id), "page": p.page, "clause_ref": p.clause_ref, "text": p.text} for p in passages
            ]
        }
        try:
            return ModelInputs.model_validate(await self._ai.extract_bid_inputs(payload))
        except PROVIDER_ERRORS:
            return None

    async def _require_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender:
        tender = await self._repository.get_tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        return tender

    async def _authorize(self, session: AsyncSession, tenant_id: UUID, actor_id: UUID) -> None:
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})

    async def _cached(
        self, session: AsyncSession, tenant_id: UUID, idempotency_key: str, endpoint: str, request_hash: str
    ) -> dict[str, Any] | None:
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        return cached["body"] if cached is not None else None

    async def _save_response(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        idempotency_key: str,
        endpoint: str,
        request_hash: str,
        body: dict[str, Any],
    ) -> None:
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=body,
        )

    async def _record(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        action: str,
        entity_type: str,
        entity_id: UUID,
        payload: dict[str, Any],
    ) -> None:
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            payload={"entity_id": str(entity_id), **payload},
        )


def _stored(verified: VerifiedInputs, passages: list[Candidate]) -> dict[str, Any]:
    """The verified items as stored: each list with stable item keys, plus every passage the model was given."""
    body: dict[str, Any] = {}
    for name in LIST_NAMES:
        body[name] = [
            {
                "item_key": f"{name}-{index}",
                "text": item.text,
                "citations": [{"chunk_id": str(c.chunk_id), "quote": c.quote} for c in item.citations],
                "kind": item.kind,
                "date_text": item.date_text,
            }
            for index, item in enumerate(verified.lists[name])
        ]
    body["sources"] = [
        {
            "chunk_id": str(p.id),
            "document_id": str(p.document_id),
            "document_name": p.document_name,
            "page": p.page,
            "clause_ref": p.clause_ref,
            "text": p.text,
        }
        for p in passages
    ]
    return body


def _out(row: BidInputExtraction, confirmed: dict[str, UUID]) -> BidInputsOut:
    body = row.result_json

    def items(name: str) -> list[InputItemOut]:
        return [
            InputItemOut(
                item_key=item["item_key"],
                text=item["text"],
                citations=[CitationOut(**c) for c in item["citations"]],
                kind=item.get("kind"),
                date_text=item.get("date_text"),
                verification_status="CONFIRMED" if item["item_key"] in confirmed else "NEEDS_REVIEW",
                confirmed_by=confirmed.get(item["item_key"]),
            )
            for item in body.get(name, [])
        ]

    return BidInputsOut(
        extraction_id=row.id,
        tender_version_id=row.tender_version_id,
        provider=row.provider,
        created_at=row.created_at,
        created_by=row.created_by,
        kept_count=row.kept_count,
        dropped_count=row.dropped_count,
        mandatory_conditions=items("mandatory_conditions"),
        evaluation_criteria=items("evaluation_criteria"),
        required_forms=items("required_forms"),
        deadlines=items("deadlines"),
        sources=[SourceOut(**s) for s in body.get("sources", [])],
    )
