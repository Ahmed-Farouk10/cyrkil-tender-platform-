"""LLM provider abstractions and implementations (offline fixture, Ollama, Gemini)."""

from abc import ABC, abstractmethod
from contextvars import ContextVar
import hashlib
import json
import math
import random
import re
from typing import Any

import httpx

from app.config import AiWorkerSettings
from app.guardrails import normalize_whitespace
from app.schemas import (
    AI_DISCLOSURE_TEXT,
    EMBEDDING_DIMENSIONS,
    AnswerPassagesRequest,
    AnswerPassagesResponse,
    BidInputDeadline,
    BidInputItem,
    BidInputsRequest,
    BidInputsResponse,
    CitedField,
    ExtractClausesRequest,
    ExtractedClause,
    ExtractedItem,
    ExtractItemsRequest,
    ItemCitation,
    GroundedAskRequest,
    HsMatchRequest,
    HsMatchResponse,
    PassageCitation,
    PassageClaim,
    TranslateRequest,
    TranslateResponse,
)
from app.usage import record_usage

_CLAUSE_REF_PATTERN = re.compile(r"\b(?:Clause|Section|Article|Art\.?)\s+\d+(?:\.\d+)*\b", re.IGNORECASE)
# Multilingual embeddings (1024 dimensions): tender documents are French as often as English.
CLOUDFLARE_EMBEDDING_MODEL = "@cf/baai/bge-m3"
# Cross-encoder reranker: orders candidate passages for a question; it writes no text.
CLOUDFLARE_RERANK_MODEL = "@cf/baai/bge-reranker-base"
AI_ROUTES = ("primary", "cheapest", "fallback_only")


def _infer_category(text: str) -> str:
    lowered = text.lower()
    if any(kw in lowered for kw in ("iso", "standard", "pump", "technical", "specification", "kw", "m3")):
        return "TECHNICAL"
    if any(kw in lowered for kw in ("bond", "guarantee", "payment", "price", "eur", "usd", "financial")):
        return "FINANCIAL"
    if any(kw in lowered for kw in ("deadline", "delivery", "days", "schedule", "months")):
        return "DELIVERY"
    return "COMPLIANCE"


def _extract_first_quote(page_text: str) -> str:
    normalized = normalize_whitespace(page_text)
    for sep in (". ", "; ", "\n"):
        if sep in normalized:
            candidate = normalized.split(sep, 1)[0].strip()
            if len(candidate) >= 12:
                return candidate
    return normalized[:200]


def _phrases(raw: dict[str, Any]) -> list[str]:
    value = raw.get("matched_because")
    return [str(p) for p in value][:20] if isinstance(value, list) else []


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.DOTALL).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            return json.loads(cleaned[start : end + 1])
        raise


_ITEMS_PROMPT = (
    "Break the tender document down into the items to be supplied. Output ONLY valid JSON: "
    '{"items": [{"description": FIELD, "quantity": FIELD|null, "unit": FIELD|null, '
    '"specifications": [FIELD], "certificates": [FIELD]}]} where FIELD is '
    '{"value": str, "page": int, "clause_ref": str, "verbatim_quote": str, "confidence": float}. '
    "value MUST be copied word for word and appear inside verbatim_quote; verbatim_quote MUST be an exact "
    "substring of that page. quantity.value is a plain decimal number. certificates are conformity documents "
    "or certificates the supplier must provide. Never invent a value: omit what the document does not state."
)


def _parse_items(raw: dict[str, Any], request: ExtractItemsRequest) -> list[ExtractedItem]:
    """Model JSON to items; malformed fields are dropped, grounding is checked by the guardrail."""

    def field(data: Any, number: bool = False) -> CitedField | None:
        if not isinstance(data, dict):
            return None
        value = str(data.get("value") or "").strip()[:4000]
        if number:
            value = value.replace(",", ".")
            if not re.fullmatch(r"\d{1,14}(\.\d+)?", value):
                return None
        if not value:
            return None
        quote = str(data.get("verbatim_quote") or "").strip()[:2000]
        page = data.get("page")
        citation = None
        if quote and isinstance(page, int) and page >= 1:
            citation = ItemCitation(
                document_version_id=request.document_version_id,
                page=page,
                clause_ref=str(data.get("clause_ref") or f"Page {page}").strip()[:64] or f"Page {page}",
                verbatim_quote=quote,
            )
        try:
            confidence = max(0.0, min(1.0, float(data.get("confidence", 0.0))))
        except (TypeError, ValueError):
            confidence = 0.0
        return CitedField(value=value, citation=citation, confidence=confidence)

    def fields(data: Any) -> list[CitedField]:
        return [f for f in map(field, data if isinstance(data, list) else []) if f][:100]

    items: list[ExtractedItem] = []
    for entry in raw.get("items") or []:
        if not isinstance(entry, dict):
            continue
        description = field(entry.get("description"))
        if description is None:
            continue
        items.append(
            ExtractedItem(
                description=description,
                quantity=field(entry.get("quantity"), number=True),
                unit=field(entry.get("unit")),
                specifications=fields(entry.get("specifications")),
                certificates=fields(entry.get("certificates")),
            )
        )
    return items[:200]


# Offline fixture: reads only lines written as "Item 1: pumps | 12 units | spec: ... | certificate: ..."
_ITEM_LINE = re.compile(r"^\s*(?:Item|Lot|Article)\s+([\w.-]+)\s*[:\-]\s*(.+)$", re.IGNORECASE)
_QUANTITY = re.compile(r"^(?:quantity\s*:\s*)?(\d+(?:[.,]\d+)?)\s+([^\W\d_][\w./-]*)$", re.IGNORECASE)
_SPEC = re.compile(r"^spec(?:ification)?\s*:\s*(.+)$", re.IGNORECASE)
_CERT = re.compile(r"^certificates?\s*:\s*(.+)$", re.IGNORECASE)


def _fixture_items(request: ExtractItemsRequest) -> list[ExtractedItem]:
    items: list[ExtractedItem] = []
    for page in sorted(request.source_pages):
        for line in request.source_pages[page].splitlines():
            found = _ITEM_LINE.match(line)
            if not found:
                continue
            quote = line.strip()[:2000]
            citation = ItemCitation(
                document_version_id=request.document_version_id,
                page=page,
                clause_ref=f"Item {found.group(1)}"[:64],
                verbatim_quote=quote,
            )

            def cited(value: str) -> CitedField:
                # confidence 0.0: a fixture read, not a model inference, so it can never verify itself.
                return CitedField(value=value.strip(), citation=citation, confidence=0.0)

            parts = [part.strip() for part in found.group(2).split("|") if part.strip()]
            if not parts:
                continue
            item = ExtractedItem(description=cited(parts[0]))
            for part in parts[1:]:
                if amount := _QUANTITY.match(part):
                    item.quantity = cited(amount.group(1).replace(",", "."))
                    item.unit = cited(amount.group(2))
                elif spec := _SPEC.match(part):
                    item.specifications.append(cited(spec.group(1)))
                elif cert := _CERT.match(part):
                    item.certificates.append(cited(cert.group(1)))
            items.append(item)
    return items[:200]


def _pseudo_vector(text: str) -> list[float]:
    """Hash-seeded unit vector: the offline fixture's embedding. Same text, same vector, so CI is stable."""
    seed = int.from_bytes(hashlib.sha256(text.encode("utf-8")).digest()[:8], "big")
    rng = random.Random(seed)
    values = [rng.uniform(-1.0, 1.0) for _ in range(EMBEDDING_DIMENSIONS)]
    norm = math.sqrt(sum(v * v for v in values)) or 1.0
    return [v / norm for v in values]


def _record_cloudflare_usage(model: str, result: Any, prompt_chars: int, output_chars: int) -> None:
    """Tokens a call used: Cloudflare's own count when it returns one, else characters / 4 (an estimate)."""
    usage = result.get("usage") if isinstance(result, dict) else None
    if isinstance(usage, dict) and "prompt_tokens" in usage:
        record_usage(model, usage["prompt_tokens"], usage.get("completion_tokens", 0), measured=True)
    else:
        record_usage(model, prompt_chars // 4, output_chars // 4, measured=False)


def _passage_prompts(request: AnswerPassagesRequest) -> tuple[str, str]:
    """System and user prompt for a grounded answer. The model sees the passages and nothing else."""
    passages = [
        {"chunk_id": str(p.chunk_id), "page": p.page, "clause_ref": p.clause_ref, "text": p.text}
        for p in request.passages
    ]
    system = (
        "You answer a question about tender documents using ONLY the passages given. Use no outside knowledge. "
        'Output ONLY valid JSON: {"claims": [{"citations": [{"chunk_id": str, "quote": str}], "label": str}], '
        '"unanswered": [str]}. Each claim has one citation. Its quote comes first and is copied character for character '
        "from the passage with that chunk_id. The label is optional, at most six words, and names what the quote answers, "
        'for example "deadline for offers". Write label words in lower case unless they are names or codes that appear in '
        "the quote. A label never contains a number, date, name or code that is not in its quote. "
        "A quote answers only the exact question: a quote about a different subject, such as another penalty, amount or "
        "date than the one asked, is not an answer. Then put that part of the question in unanswered instead. "
        "The label names what the quote is actually about, not the wording of the question. "
        "List in unanswered each part of the question the passages do not answer."
    )
    user = f"Language: {request.response_lang}\nQuestion: {request.question}\nPassages JSON: {json.dumps(passages)}"
    return system, user


def _parse_passage_answer(raw: dict[str, Any], provider: str) -> AnswerPassagesResponse:
    """Model JSON to a strict answer; a malformed answer raises ValueError, which the fallback handles."""
    return AnswerPassagesResponse(
        claims=raw.get("claims") or [],
        unanswered=raw.get("unanswered") or [],
        provider=provider,
    )


_BID_INPUT_CUES = {
    "mandatory_conditions": re.compile(r"\b(?:shall|must|mandatory|required)\b", re.IGNORECASE),
    "evaluation_criteria": re.compile(r"\b(?:criteria|evaluation|points|scoring)\b", re.IGNORECASE),
    "required_forms": re.compile(r"\b(?:forms?|annex|declaration)\b", re.IGNORECASE),
}
_DURATION = re.compile(r"\b\d+\s+(?:days?|weeks?|months?)\b", re.IGNORECASE)
_FIXTURE_CAP = 20


def _bid_input_prompts(request: BidInputsRequest) -> tuple[str, str]:
    """System and user prompt for the four bid inputs. The model sees the passages and nothing else."""
    passages = [
        {"chunk_id": str(p.chunk_id), "page": p.page, "clause_ref": p.clause_ref, "text": p.text} for p in request.passages
    ]
    system = (
        "You list the bid inputs of a tender, using ONLY the passages given. Use no outside knowledge. "
        "mandatory_conditions: what a bidder shall, must or is required to do. evaluation_criteria: how bids are scored. "
        "required_forms: forms, annexes and declarations to submit. deadlines: dates and time limits. "
        'Output ONLY valid JSON: {"mandatory_conditions": [ITEM], "evaluation_criteria": [ITEM], "required_forms": [ITEM], '
        '"deadlines": [DEADLINE]} where ITEM = {"text": str, "citations": [{"chunk_id": str, "quote": str}]} and '
        'DEADLINE = {"kind": "CLOSING" or "ENQUIRY" or "SITE_VISIT" or "OTHER", "date_text": str, "text": str, '
        '"citations": [{"chunk_id": str, "quote": str}]}. '
        "Every quote MUST be copied word for word from the passage whose chunk_id it cites. "
        "Write each text using only words that appear in its quote. date_text MUST be copied word for word from "
        "a quote and never converted to a date. Use an empty list for any list the passages do not support."
    )
    user = f"Passages JSON: {json.dumps(passages)}"
    return system, user


def _parse_bid_inputs(raw: dict[str, Any], provider: str) -> BidInputsResponse:
    """Model JSON to strict bid inputs; malformed output raises ValueError, which the fallback handles."""
    return BidInputsResponse(
        mandatory_conditions=raw.get("mandatory_conditions") or [],
        evaluation_criteria=raw.get("evaluation_criteria") or [],
        required_forms=raw.get("required_forms") or [],
        deadlines=raw.get("deadlines") or [],
        provider=provider,
    )


def _sentences(text: str) -> list[str]:
    return [s.strip()[:1000] for s in re.split(r"(?<=[.;])\s+", normalize_whitespace(text)) if s.strip()]


def _deadline_kind(sentence: str) -> str:
    lowered = sentence.lower()
    if "site visit" in lowered:
        return "SITE_VISIT"
    if "enquir" in lowered or "question" in lowered:
        return "ENQUIRY"
    if "clos" in lowered or "deadline" in lowered or "submi" in lowered:
        return "CLOSING"
    return "OTHER"


def _fixture_bid_inputs(request: BidInputsRequest) -> BidInputsResponse:
    """Offline answer: each sentence that matches a list's cue, quoted verbatim, plus one fabricated item to be dropped."""
    lists: dict[str, list[BidInputItem]] = {name: [] for name in _BID_INPUT_CUES}
    deadlines: list[BidInputDeadline] = []
    for passage in request.passages:
        for sentence in _sentences(passage.text):
            cited = [PassageCitation(chunk_id=passage.chunk_id, quote=sentence)]
            for name, cue in _BID_INPUT_CUES.items():
                if cue.search(sentence) and len(lists[name]) < _FIXTURE_CAP:
                    lists[name].append(BidInputItem(text=sentence, citations=cited))
            duration = _DURATION.search(sentence)
            if duration and len(deadlines) < _FIXTURE_CAP:
                deadlines.append(
                    BidInputDeadline(
                        kind=_deadline_kind(sentence), date_text=duration.group(0), text=sentence, citations=cited
                    )
                )
    # Quoted text that is not in any passage: core-api must drop it.
    fabricated = BidInputItem(
        text="Bid bond of 999 EUR is required.",
        citations=[PassageCitation(chunk_id=request.passages[0].chunk_id, quote="Bid bond of 999 EUR")],
    )
    lists["mandatory_conditions"].append(fabricated)
    return BidInputsResponse(
        mandatory_conditions=lists["mandatory_conditions"],
        evaluation_criteria=lists["evaluation_criteria"],
        required_forms=lists["required_forms"],
        deadlines=deadlines,
        provider="offline_fixture",
    )


class LLMProvider(ABC):
    """Abstract interface for AI worker LLM backends."""

    name: str

    @property
    def answered_by(self) -> str:
        """Provider that produced the last answer, recorded in every AI response."""
        return self.name

    async def embed(self, texts: list[str]) -> list[list[float]]:
        """One embedding vector per text. Providers without an embedding model refuse, rather than guess."""
        raise RuntimeError(f"Provider '{self.name}' has no embedding model; use cloudflare or offline_fixture")

    async def rerank(self, question: str, passages: list[str]) -> list[float]:
        """One relevance score per passage, in order. Providers without a reranker refuse; core-api keeps its order."""
        raise RuntimeError(f"Provider '{self.name}' has no reranker; use cloudflare or offline_fixture")

    async def rewrite_query(self, question: str) -> str:
        """Search keywords for a question. Never facts, never an answer."""
        raise RuntimeError(f"Provider '{self.name}' cannot rewrite queries; use cloudflare or offline_fixture")

    @abstractmethod
    async def answer_passages(self, request: AnswerPassagesRequest) -> AnswerPassagesResponse:
        """Answer a question from the given passages only, with a quote per claim, at temperature 0."""

    @abstractmethod
    async def extract_bid_inputs(self, request: BidInputsRequest) -> BidInputsResponse:
        """Propose mandatory conditions, criteria, forms and deadlines from the given passages, each with quotes."""

    @abstractmethod
    async def extract_clauses(self, request: ExtractClausesRequest) -> list[ExtractedClause]:
        """Extract structured tender clauses with verbatim citations."""

    @abstractmethod
    async def extract_items(self, request: ExtractItemsRequest) -> list[ExtractedItem]:
        """Break a tender document into items with a citation per field."""

    @abstractmethod
    async def match_hs_code(self, request: HsMatchRequest) -> HsMatchResponse:
        """Propose HS and CPV codes for a cited tender requirement."""

    @abstractmethod
    async def translate(self, request: TranslateRequest) -> TranslateResponse:
        """Translate tender text between EN, FR, and AR while preserving clause refs."""

    @abstractmethod
    async def answer_grounded(self, request: GroundedAskRequest) -> str:
        """Synthesize an answer strictly from supplied notices, citing [external_ref]."""


class OfflineFixtureProvider(LLMProvider):
    """Deterministic zero-quota offline provider for tests and local development."""

    name = "offline_fixture"

    async def extract_clauses(self, request: ExtractClausesRequest) -> list[ExtractedClause]:
        clauses: list[ExtractedClause] = []
        for page_num in sorted(request.source_pages):
            page_text = request.source_pages[page_num]
            quote = _extract_first_quote(page_text)
            clauses.append(
                ExtractedClause(
                    document_version_id=request.document_version_id,
                    page_number=page_num,
                    clause_ref=f"Section {page_num}.1",
                    category=_infer_category(page_text),
                    requirement_text=f"Comply with requirement: {quote}",
                    verbatim_quote=quote,
                    confidence=0.94,
                    verification_status="VERIFIED",
                    guardrail_reason=None,
                    ai_disclosure=AI_DISCLOSURE_TEXT,
                )
            )
        return clauses

    async def extract_items(self, request: ExtractItemsRequest) -> list[ExtractedItem]:
        return _fixture_items(request)

    async def match_hs_code(self, request: HsMatchRequest) -> HsMatchResponse:
        combined_text = f"{request.verbatim_quote} {request.source_text or ''}".lower()
        is_pump = "pump" in combined_text
        return HsMatchResponse(
            document_version_id=request.document_version_id,
            page_number=request.page_number,
            clause_ref=request.clause_ref,
            verbatim_quote=request.verbatim_quote,
            proposed_hs_code="8413.70" if is_pump else None,
            proposed_cpv_code="42122220-8" if is_pump else None,
            rationale="Offline demo fixture, not a model inference.",
            matched_because=re.findall(r"\bpump\w*", combined_text)[:1],
            confidence=0.0,
            verification_status="NEEDS_REVIEW",
            guardrail_reason="offline_fixture: deterministic demo fixture, not a model inference",
            ai_disclosure=AI_DISCLOSURE_TEXT,
        )

    async def translate(self, request: TranslateRequest) -> TranslateResponse:
        detected = _CLAUSE_REF_PATTERN.findall(request.text)
        preserved = list(dict.fromkeys([*request.clause_refs, *detected]))
        return TranslateResponse(
            source_lang=request.source_lang,
            target_lang=request.target_lang,
            translated_text=normalize_whitespace(request.text),
            preserved_clause_refs=preserved,
            translation_status="NOT_TRANSLATED_OFFLINE_FIXTURE",
            ai_disclosure=AI_DISCLOSURE_TEXT,
        )

    async def answer_grounded(self, request: GroundedAskRequest) -> str:
        lines = [f"Found {len(request.notices)} live official tenders:"]
        for n in request.notices[:6]:
            lines.append(f"- [{n.external_ref}] ({n.portal} · {n.country}): {n.title} — Buyer: {n.buyer_name}")
        return "\n".join(lines)

    async def embed(self, texts: list[str]) -> list[list[float]]:
        return [_pseudo_vector(text) for text in texts]

    async def rerank(self, question: str, passages: list[str]) -> list[float]:
        words = set(re.findall(r"\w+", question.lower()))
        return [len(words & set(re.findall(r"\w+", p.lower()))) / (len(words) or 1) for p in passages]

    async def rewrite_query(self, question: str) -> str:
        return question

    async def answer_passages(self, request: AnswerPassagesRequest) -> AnswerPassagesResponse:
        # Fixture: the first sentence of each leading passage, quoted verbatim. Relevance is core-api's call.
        claims = [
            PassageClaim(citations=[PassageCitation(chunk_id=p.chunk_id, quote=_extract_first_quote(p.text))])
            for p in request.passages[:3]
        ]
        return AnswerPassagesResponse(claims=claims, provider=self.name)

    async def extract_bid_inputs(self, request: BidInputsRequest) -> BidInputsResponse:
        return _fixture_bid_inputs(request)


class OllamaProvider(LLMProvider):
    """Local Ollama provider calling /api/generate."""

    name = "ollama"

    def __init__(self, base_url: str, model: str) -> None:
        self._base_url = base_url.rstrip("/")
        self._model = model

    async def _generate_json(self, prompt: str) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                f"{self._base_url}/api/generate",
                json={
                    "model": self._model,
                    "prompt": prompt,
                    "stream": False,
                    "format": "json",
                    "options": {"temperature": 0.0},
                },
            )
            response.raise_for_status()
            data = response.json()
        return _extract_json_object(data["response"])

    async def extract_clauses(self, request: ExtractClausesRequest) -> list[ExtractedClause]:
        prompt = (
            "Extract tender clauses as JSON {'clauses': [...]} with fields "
            "page_number, clause_ref, category, requirement_text, verbatim_quote, confidence. "
            f"Pages: {json.dumps(request.source_pages)}"
        )
        raw = await self._generate_json(prompt)
        clauses: list[ExtractedClause] = []
        for item in raw.get("clauses", []):
            clauses.append(
                ExtractedClause(
                    document_version_id=request.document_version_id,
                    page_number=item["page_number"],
                    clause_ref=item["clause_ref"],
                    category=item["category"],
                    requirement_text=item["requirement_text"],
                    verbatim_quote=item["verbatim_quote"],
                    confidence=float(item["confidence"]),
                    verification_status="VERIFIED",
                    ai_disclosure=AI_DISCLOSURE_TEXT,
                )
            )
        return clauses

    async def extract_items(self, request: ExtractItemsRequest) -> list[ExtractedItem]:
        raw = await self._generate_json(f"{_ITEMS_PROMPT} Pages: {json.dumps(request.source_pages)}")
        return _parse_items(raw, request)

    async def match_hs_code(self, request: HsMatchRequest) -> HsMatchResponse:
        prompt = (
            "Return JSON with proposed_hs_code, proposed_cpv_code, rationale, confidence, matched_because "
            "(list of exact phrases copied from the text that justify the codes) "
            f"for quote: {request.verbatim_quote} Text: {request.source_text or ''}"
        )
        raw = await self._generate_json(prompt)
        return HsMatchResponse(
            document_version_id=request.document_version_id,
            page_number=request.page_number,
            clause_ref=request.clause_ref,
            verbatim_quote=request.verbatim_quote,
            proposed_hs_code=raw["proposed_hs_code"],
            proposed_cpv_code=raw["proposed_cpv_code"],
            rationale=raw["rationale"],
            matched_because=_phrases(raw),
            confidence=float(raw["confidence"]),
            verification_status="VERIFIED",
            ai_disclosure=AI_DISCLOSURE_TEXT,
        )

    async def translate(self, request: TranslateRequest) -> TranslateResponse:
        prompt = (
            f"Translate from {request.source_lang} to {request.target_lang} preserving clause refs "
            f"{request.clause_refs}. Return JSON {{'translated_text': str, 'preserved_clause_refs': list}}. "
            f"Text: {request.text}"
        )
        raw = await self._generate_json(prompt)
        return TranslateResponse(
            source_lang=request.source_lang,
            target_lang=request.target_lang,
            translated_text=raw["translated_text"],
            preserved_clause_refs=raw.get("preserved_clause_refs", request.clause_refs),
            ai_disclosure=AI_DISCLOSURE_TEXT,
        )

    async def answer_grounded(self, request: GroundedAskRequest) -> str:
        notices_text = "\n".join(
            f"[{n.external_ref}] ({n.portal}, {n.country}) Title: {n.title} | Buyer: {n.buyer_name} | Deadline: {n.deadline or 'See notice'}"
            for n in request.notices[:8]
        )
        prompt = (
            f"Answer ONLY using these live notices in {request.response_lang}. Cite exact [external_ref] brackets. "
            f'Return JSON {{"answer": str}}. Question: {request.question}\nNotices:\n{notices_text}'
        )
        raw = await self._generate_json(prompt)
        return str(raw.get("answer") or "")

    async def answer_passages(self, request: AnswerPassagesRequest) -> AnswerPassagesResponse:
        system, user = _passage_prompts(request)
        raw = await self._generate_json(f"{system}\n{user}")
        return _parse_passage_answer(raw, self.name)

    async def extract_bid_inputs(self, request: BidInputsRequest) -> BidInputsResponse:
        system, user = _bid_input_prompts(request)
        raw = await self._generate_json(f"{system}\n{user}")
        return _parse_bid_inputs(raw, self.name)


class GeminiCloudProvider(LLMProvider):
    """Gemini API provider with SHA-256 response cache and per-run call-count guard."""

    name = "gemini"

    def __init__(self, api_key: str, model: str, max_calls_per_run: int = 10) -> None:
        self._api_key = api_key
        self._model = model
        self._max_calls_per_run = max_calls_per_run
        self._call_count = 0
        self._cache: dict[str, dict[str, Any]] = {}

    @staticmethod
    def _cache_key(operation: str, payload: dict[str, Any]) -> str:
        serialized = json.dumps({"op": operation, "payload": payload}, sort_keys=True, default=str)
        return hashlib.sha256(serialized.encode("utf-8")).hexdigest()

    async def _call_gemini_json(self, operation: str, payload: dict[str, Any], prompt: str) -> dict[str, Any]:
        key = self._cache_key(operation, payload)
        if key in self._cache:
            return self._cache[key]

        if self._call_count >= self._max_calls_per_run:
            raise RuntimeError(
                f"Gemini call-count guard exceeded ({self._max_calls_per_run} max calls per run)"
            )
        if not self._api_key:
            raise RuntimeError("GEMINI_API_KEY is required when ai_provider='gemini'")

        self._call_count += 1
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/{self._model}:generateContent"
        )
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                url,
                params={"key": self._api_key},
                json={
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {"responseMimeType": "application/json", "temperature": 0.0},
                },
            )
            response.raise_for_status()
            data = response.json()

        text = data["candidates"][0]["content"]["parts"][0]["text"]
        parsed = _extract_json_object(text)
        self._cache[key] = parsed
        return parsed

    async def extract_clauses(self, request: ExtractClausesRequest) -> list[ExtractedClause]:
        prompt = (
            "Extract tender clauses as JSON {'clauses': [...]} with fields "
            "page_number, clause_ref, category, requirement_text, verbatim_quote, confidence. "
            f"Pages: {json.dumps(request.source_pages)}"
        )
        raw = await self._call_gemini_json("extract_clauses", request.model_dump(mode="json"), prompt)
        clauses: list[ExtractedClause] = []
        for item in raw.get("clauses", []):
            clauses.append(
                ExtractedClause(
                    document_version_id=request.document_version_id,
                    page_number=item["page_number"],
                    clause_ref=item["clause_ref"],
                    category=item["category"],
                    requirement_text=item["requirement_text"],
                    verbatim_quote=item["verbatim_quote"],
                    confidence=float(item["confidence"]),
                    verification_status="VERIFIED",
                    ai_disclosure=AI_DISCLOSURE_TEXT,
                )
            )
        return clauses

    async def extract_items(self, request: ExtractItemsRequest) -> list[ExtractedItem]:
        prompt = f"{_ITEMS_PROMPT} Pages: {json.dumps(request.source_pages)}"
        raw = await self._call_gemini_json("extract_items", request.model_dump(mode="json"), prompt)
        return _parse_items(raw, request)

    async def match_hs_code(self, request: HsMatchRequest) -> HsMatchResponse:
        prompt = (
            "Return JSON with proposed_hs_code, proposed_cpv_code, rationale, confidence, matched_because "
            "(list of exact phrases copied from the text that justify the codes) "
            f"for quote: {request.verbatim_quote} Text: {request.source_text or ''}"
        )
        raw = await self._call_gemini_json("match_hs_code", request.model_dump(mode="json"), prompt)
        return HsMatchResponse(
            document_version_id=request.document_version_id,
            page_number=request.page_number,
            clause_ref=request.clause_ref,
            verbatim_quote=request.verbatim_quote,
            proposed_hs_code=raw["proposed_hs_code"],
            proposed_cpv_code=raw["proposed_cpv_code"],
            rationale=raw["rationale"],
            matched_because=_phrases(raw),
            confidence=float(raw["confidence"]),
            verification_status="VERIFIED",
            ai_disclosure=AI_DISCLOSURE_TEXT,
        )

    async def translate(self, request: TranslateRequest) -> TranslateResponse:
        prompt = (
            f"Translate from {request.source_lang} to {request.target_lang} preserving clause refs "
            f"{request.clause_refs}. Return JSON {{'translated_text': str, 'preserved_clause_refs': list}}. "
            f"Text: {request.text}"
        )
        raw = await self._call_gemini_json("translate", request.model_dump(mode="json"), prompt)
        return TranslateResponse(
            source_lang=request.source_lang,
            target_lang=request.target_lang,
            translated_text=raw["translated_text"],
            preserved_clause_refs=raw.get("preserved_clause_refs", request.clause_refs),
            ai_disclosure=AI_DISCLOSURE_TEXT,
        )

    async def answer_grounded(self, request: GroundedAskRequest) -> str:
        notices_text = "\n".join(
            f"[{n.external_ref}] ({n.portal}, {n.country}) Title: {n.title} | Buyer: {n.buyer_name} | Deadline: {n.deadline or 'See notice'}"
            for n in request.notices[:8]
        )
        prompt = (
            f"Answer ONLY using these live notices in {request.response_lang}. Cite exact [external_ref] brackets. "
            f'Return JSON {{"answer": str}}. Question: {request.question}\nNotices:\n{notices_text}'
        )
        raw = await self._call_gemini_json(
            "answer_grounded", request.model_dump(mode="json"), prompt
        )
        return str(raw.get("answer") or "")

    async def answer_passages(self, request: AnswerPassagesRequest) -> AnswerPassagesResponse:
        system, user = _passage_prompts(request)
        raw = await self._call_gemini_json(
            "answer_passages", request.model_dump(mode="json"), f"{system}\n{user}"
        )
        return _parse_passage_answer(raw, self.name)

    async def extract_bid_inputs(self, request: BidInputsRequest) -> BidInputsResponse:
        system, user = _bid_input_prompts(request)
        raw = await self._call_gemini_json(
            "extract_bid_inputs", request.model_dump(mode="json"), f"{system}\n{user}"
        )
        return _parse_bid_inputs(raw, self.name)


class CloudflareWorkersAIProvider(LLMProvider):
    """Cloudflare Workers AI REST provider with SHA-256 response cache."""

    name = "cloudflare"

    def __init__(self, account_id: str, api_token: str, model: str) -> None:
        self._account_id = account_id.lstrip("\ufeff").strip()
        self._api_token = api_token.lstrip("\ufeff").strip()
        self._model = model.lstrip("\ufeff").strip() or "@cf/meta/llama-3.1-8b-instruct"
        self._cache: dict[str, dict[str, Any]] = {}

    @staticmethod
    def _cache_key(operation: str, payload: dict[str, Any]) -> str:
        serialized = json.dumps({"op": operation, "payload": payload}, sort_keys=True, default=str)
        return hashlib.sha256(serialized.encode("utf-8")).hexdigest()

    async def _call_cloudflare_json(
        self,
        operation: str,
        payload: dict[str, Any],
        system_prompt: str,
        user_prompt: str,
        max_tokens: int = 1024,
        temperature: float = 0.1,
    ) -> dict[str, Any]:
        key = self._cache_key(operation, payload)
        if key in self._cache:
            return self._cache[key]

        if not self._account_id or not self._api_token:
            raise RuntimeError(
                "CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required when ai_provider='cloudflare'"
            )

        url = f"https://api.cloudflare.com/client/v4/accounts/{self._account_id}/ai/run/{self._model}"
        async with httpx.AsyncClient(timeout=25.0) as client:
            response = await client.post(
                url,
                headers={"Authorization": f"Bearer {self._api_token}"},
                json={
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                },
            )
            response.raise_for_status()
            data = response.json()

        result = data.get("result") or {}
        if isinstance(result.get("response"), dict):
            parsed = result["response"]
        elif isinstance(result.get("response"), str) and result["response"].strip():
            parsed = _extract_json_object(result["response"])
        else:
            choices = result.get("choices") or []
            content = choices[0]["message"]["content"]
            parsed = _extract_json_object(content)

        _record_cloudflare_usage(self._model, result, len(system_prompt) + len(user_prompt), len(json.dumps(parsed)))
        self._cache[key] = parsed
        return parsed

    async def extract_clauses(self, request: ExtractClausesRequest) -> list[ExtractedClause]:
        system_prompt = (
            "You are a strict procurement document extractor. Output ONLY valid JSON matching "
            '{"clauses": [{"page_number": int, "clause_ref": str, '
            '"category": "TECHNICAL"|"CERTIFICATION"|"FINANCIAL"|"DELIVERY"|"COMPLIANCE", '
            '"requirement_text": str, "verbatim_quote": str, "confidence": float}]}. '
            "CRITICAL: verbatim_quote MUST be an exact, word-for-word substring copied from the page text."
        )
        user_prompt = f"Extract all key tender requirements per page. Pages JSON: {json.dumps(request.source_pages)}"
        raw = await self._call_cloudflare_json(
            "extract_clauses", request.model_dump(mode="json"), system_prompt, user_prompt
        )
        default_page = min(request.source_pages.keys())
        clauses: list[ExtractedClause] = []
        for idx, item in enumerate(raw.get("clauses", []), start=1):
            raw_page = item.get("page_number", default_page)
            page_num = int(raw_page) if isinstance(raw_page, (int, float)) and int(raw_page) >= 1 else default_page
            clause_ref = str(item.get("clause_ref") or f"Section {page_num}.{idx}").strip() or f"Section {page_num}.{idx}"
            category = str(item.get("category") or "COMPLIANCE").strip() or "COMPLIANCE"
            req_text = str(item.get("requirement_text") or "").strip()
            quote = str(item.get("verbatim_quote") or "").strip()
            if not req_text or not quote:
                continue
            conf_raw = float(item.get("confidence", 0.85))
            conf = max(0.0, min(1.0, conf_raw))
            clauses.append(
                ExtractedClause(
                    document_version_id=request.document_version_id,
                    page_number=page_num,
                    clause_ref=clause_ref,
                    category=category,
                    requirement_text=req_text,
                    verbatim_quote=quote,
                    confidence=conf,
                    verification_status="VERIFIED",
                    ai_disclosure=AI_DISCLOSURE_TEXT,
                )
            )
        return clauses

    async def extract_items(self, request: ExtractItemsRequest) -> list[ExtractedItem]:
        raw = await self._call_cloudflare_json(
            "extract_items",
            request.model_dump(mode="json"),
            _ITEMS_PROMPT,
            f"Pages JSON: {json.dumps(request.source_pages)}",
            max_tokens=4096,
        )
        return _parse_items(raw, request)

    async def match_hs_code(self, request: HsMatchRequest) -> HsMatchResponse:
        system_prompt = (
            "You are a customs & public procurement classifier. Output ONLY valid JSON: "
            '{"proposed_hs_code": str, "proposed_cpv_code": str, "rationale": str, "confidence": float, '
            '"matched_because": [str]}. matched_because holds exact phrases copied from the text.'
        )
        user_prompt = (
            f"Classify HS (6-digit e.g. 8413.70) and EU CPV (e.g. 42122220-8) for clause {request.clause_ref}: "
            f"{request.verbatim_quote}\nText: {request.source_text or ''}"
        )
        raw = await self._call_cloudflare_json(
            "match_hs_code", request.model_dump(mode="json"), system_prompt, user_prompt
        )
        conf = max(0.0, min(1.0, float(raw.get("confidence", 0.85))))
        return HsMatchResponse(
            document_version_id=request.document_version_id,
            page_number=request.page_number,
            clause_ref=request.clause_ref,
            verbatim_quote=request.verbatim_quote,
            # A code the model did not give is left empty, never defaulted.
            proposed_hs_code=str(raw.get("proposed_hs_code") or "").strip() or None,
            proposed_cpv_code=str(raw.get("proposed_cpv_code") or "").strip() or None,
            rationale=str(raw.get("rationale") or "Matched via Cloudflare Workers AI.").strip(),
            matched_because=_phrases(raw),
            confidence=conf,
            verification_status="VERIFIED",
            ai_disclosure=AI_DISCLOSURE_TEXT,
        )

    async def translate(self, request: TranslateRequest) -> TranslateResponse:
        system_prompt = (
            "You are a technical procurement translator. Output ONLY valid JSON: "
            '{"translated_text": str, "preserved_clause_refs": list[str]}. '
            "Preserve all clause references, standard numbers, and units verbatim."
        )
        user_prompt = (
            f"Translate from {request.source_lang} to {request.target_lang}. "
            f"Clause refs to preserve: {request.clause_refs}. Text: {request.text}"
        )
        raw = await self._call_cloudflare_json(
            "translate", request.model_dump(mode="json"), system_prompt, user_prompt
        )
        detected = _CLAUSE_REF_PATTERN.findall(request.text)
        preserved = list(
            dict.fromkeys([*request.clause_refs, *detected, *(raw.get("preserved_clause_refs") or [])])
        )
        return TranslateResponse(
            source_lang=request.source_lang,
            target_lang=request.target_lang,
            translated_text=str(raw.get("translated_text") or request.text).strip(),
            preserved_clause_refs=preserved,
            ai_disclosure=AI_DISCLOSURE_TEXT,
        )

    async def answer_grounded(self, request: GroundedAskRequest) -> str:
        notices_text = "\n".join(
            f"[{n.external_ref}] ({n.portal}, {n.country}) Title: {n.title} | Buyer: {n.buyer_name} | Deadline: {n.deadline or 'See official notice'}"
            for n in request.notices[:8]
        )
        system_prompt = (
            "You are a zero-hallucination public procurement analyst. "
            "Answer ONLY using the exact notices provided below. "
            "Format cleanly in plain text (NO markdown ** bold asterisks): "
            "Line 1: a concise 1-sentence executive summary of matching open tenders. "
            "Following lines: a bullet list '- [external_ref] Title — Buyer (Country) | Deadline: ...' "
            "citing ONLY exact bracketed [external_ref] values from the list. "
            "NEVER invent notice numbers, buyers, deadlines, or facts not in the list. "
            'Output ONLY valid JSON: {"answer": str}.'
        )
        user_prompt = (
            f"Language: {request.response_lang}\nQuestion: {request.question}\n\n"
            f"Live Official Notices:\n{notices_text}"
        )
        raw = await self._call_cloudflare_json(
            "answer_grounded",
            request.model_dump(mode="json"),
            system_prompt,
            user_prompt,
        )
        return str(raw.get("answer") or "")

    async def answer_passages(self, request: AnswerPassagesRequest) -> AnswerPassagesResponse:
        system, user = _passage_prompts(request)
        raw = await self._call_cloudflare_json(
            "answer_passages", request.model_dump(mode="json"), system, user, max_tokens=2048, temperature=0.0
        )
        return _parse_passage_answer(raw, self.name)

    async def extract_bid_inputs(self, request: BidInputsRequest) -> BidInputsResponse:
        system, user = _bid_input_prompts(request)
        raw = await self._call_cloudflare_json(
            "extract_bid_inputs", request.model_dump(mode="json"), system, user, max_tokens=2048, temperature=0.0
        )
        return _parse_bid_inputs(raw, self.name)

    async def _run_model(self, model: str, body: dict[str, Any]) -> dict[str, Any]:
        if not self._account_id or not self._api_token:
            raise RuntimeError("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required for Workers AI")
        url = f"https://api.cloudflare.com/client/v4/accounts/{self._account_id}/ai/run/{model}"
        async with httpx.AsyncClient(timeout=25.0) as client:
            response = await client.post(url, headers={"Authorization": f"Bearer {self._api_token}"}, json=body)
            response.raise_for_status()
            return response.json().get("result") or {}

    async def embed(self, texts: list[str]) -> list[list[float]]:
        result = await self._run_model(CLOUDFLARE_EMBEDDING_MODEL, {"text": texts})
        vectors = result.get("data")
        # A count mismatch would attach vectors to the wrong chunks; it is refused, not repaired.
        if not isinstance(vectors, list) or len(vectors) != len(texts):
            raise ValueError("Workers AI returned a different number of embeddings than texts")
        converted = [[float(x) for x in vector] for vector in vectors]
        if any(len(vector) != EMBEDDING_DIMENSIONS for vector in converted):
            raise ValueError("Workers AI returned vectors of the wrong size")
        _record_cloudflare_usage(CLOUDFLARE_EMBEDDING_MODEL, result, sum(len(t) for t in texts), 0)
        return converted

    async def rerank(self, question: str, passages: list[str]) -> list[float]:
        result = await self._run_model(
            CLOUDFLARE_RERANK_MODEL, {"query": question, "contexts": [{"text": text} for text in passages]}
        )
        ranked = result.get("response")
        if not isinstance(ranked, list):
            raise ValueError("Workers AI reranker returned no scores")
        scores = {int(item["id"]): float(item["score"]) for item in ranked}
        # Every passage must be scored exactly once; a gap would silently misplace a passage.
        if sorted(scores) != list(range(len(passages))):
            raise ValueError("Workers AI reranker did not score every passage once")
        _record_cloudflare_usage(CLOUDFLARE_RERANK_MODEL, result, len(question) + sum(map(len, passages)), 0)
        return [scores[index] for index in range(len(passages))]

    async def rewrite_query(self, question: str) -> str:
        system_prompt = (
            "You turn a question about a tender document into search keywords. Output ONLY valid JSON: "
            '{"keywords": str}. Give three to eight words taken from the question: nouns, codes and key terms. '
            "Do not answer the question and do not add facts, numbers or dates."
        )
        raw = await self._call_cloudflare_json(
            "rewrite_query", {"question": question}, system_prompt, question, max_tokens=128, temperature=0.0
        )
        return str(raw.get("keywords") or "")[:200]


class FallbackProvider(LLMProvider):
    """Primary provider, with a second one used only when the primary times out, fails, or returns unusable output.

    Auth and configuration errors are raised, not hidden: a wrong key should be seen, not silently answered by the fallback.
    """

    def __init__(self, primary: LLMProvider, fallback: LLMProvider, *, fallback_only: bool = False) -> None:
        self._primary = primary
        self._fallback = fallback
        # Set by the budget route at the daily limit: answers come from the fallback alone, with no primary call.
        self._fallback_only = fallback_only
        # Per request (asyncio task), not per instance: the provider is shared by concurrent requests.
        self._answered_by: ContextVar[str | None] = ContextVar(f"answered_by_{id(self)}", default=None)

    @property
    def answered_by(self) -> str:
        return self._answered_by.get() or self._primary.name

    async def _answer(self, operation: str, request: Any) -> Any:
        if self._fallback_only:
            result = await getattr(self._fallback, operation)(request)
            self._answered_by.set(self._fallback.name)
            return result
        try:
            result = await getattr(self._primary, operation)(request)
            self._answered_by.set(self._primary.name)
            return result
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code != 429 and exc.response.status_code < 500:
                raise
        except (httpx.TransportError, ValueError, KeyError, IndexError):
            # Transport errors include timeouts; ValueError covers invalid JSON and failed schema validation.
            pass
        result = await getattr(self._fallback, operation)(request)
        self._answered_by.set(self._fallback.name)
        return result

    async def extract_clauses(self, request: ExtractClausesRequest) -> list[ExtractedClause]:
        return await self._answer("extract_clauses", request)

    async def extract_items(self, request: ExtractItemsRequest) -> list[ExtractedItem]:
        return await self._answer("extract_items", request)

    async def match_hs_code(self, request: HsMatchRequest) -> HsMatchResponse:
        return await self._answer("match_hs_code", request)

    async def translate(self, request: TranslateRequest) -> TranslateResponse:
        return await self._answer("translate", request)

    async def answer_grounded(self, request: GroundedAskRequest) -> str:
        return await self._answer("answer_grounded", request)

    async def answer_passages(self, request: AnswerPassagesRequest) -> AnswerPassagesResponse:
        return await self._answer("answer_passages", request)

    async def extract_bid_inputs(self, request: BidInputsRequest) -> BidInputsResponse:
        return await self._answer("extract_bid_inputs", request)

    async def rewrite_query(self, question: str) -> str:
        return await self._answer("rewrite_query", question)

    def _cloudflare(self) -> LLMProvider:
        # Embeddings and reranking use Cloudflare's models whenever it is in the pair: one vector space, and cheap.
        # They never fall back, because vectors from two models are not comparable.
        return self._fallback if self._fallback.name == "cloudflare" else self._primary

    async def embed(self, texts: list[str]) -> list[list[float]]:
        return await self._cloudflare().embed(texts)

    async def rerank(self, question: str, passages: list[str]) -> list[float]:
        return await self._cloudflare().rerank(question, passages)


def _single_provider(worker_settings: AiWorkerSettings, name: str) -> LLMProvider:
    if name == "offline_fixture":
        return OfflineFixtureProvider()
    if name == "ollama":
        return OllamaProvider(base_url=worker_settings.ollama_base_url, model=worker_settings.ollama_model)
    if name == "gemini":
        return GeminiCloudProvider(
            api_key=worker_settings.gemini_api_key,
            model=worker_settings.gemini_model,
            max_calls_per_run=worker_settings.ai_worker_max_calls_per_run,
        )
    if name == "cloudflare":
        return CloudflareWorkersAIProvider(
            account_id=worker_settings.cloudflare_account_id,
            api_token=worker_settings.cloudflare_api_token,
            model=worker_settings.cloudflare_ai_model,
        )
    raise ValueError(f"Unsupported AI provider: {name}")


def get_provider(worker_settings: AiWorkerSettings, route: str = "primary") -> LLMProvider:
    """The provider for one request. Route "cheapest" swaps in the cheap Cloudflare model; "fallback_only" answers from
    the fallback alone, because the daily budget is spent. Embeddings and reranking keep Cloudflare in every route."""
    if route not in AI_ROUTES:
        raise ValueError(f"Unsupported AI route: {route}")
    fallback_name = worker_settings.ai_fallback_provider
    if fallback_name and fallback_name == worker_settings.ai_provider:
        raise ValueError("AI_FALLBACK_PROVIDER must differ from AI_PROVIDER")
    if route == "cheapest" and worker_settings.ai_provider == "cloudflare" and worker_settings.cloudflare_cheap_ai_model:
        primary: LLMProvider = CloudflareWorkersAIProvider(
            account_id=worker_settings.cloudflare_account_id,
            api_token=worker_settings.cloudflare_api_token,
            model=worker_settings.cloudflare_cheap_ai_model,
        )
    else:
        primary = _single_provider(worker_settings, worker_settings.ai_provider)
    if route == "fallback_only":
        if not fallback_name:
            raise RuntimeError("AI_FALLBACK_PROVIDER is not configured, so no answers are possible at the daily limit")
        return FallbackProvider(primary, _single_provider(worker_settings, fallback_name), fallback_only=True)
    if not fallback_name:
        return primary
    return FallbackProvider(primary, _single_provider(worker_settings, fallback_name))
