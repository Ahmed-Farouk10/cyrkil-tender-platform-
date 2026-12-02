"""LLM provider abstractions and implementations (offline fixture, Ollama, Gemini)."""

from abc import ABC, abstractmethod
import hashlib
import json
import re
from typing import Any

import httpx

from app.config import AiWorkerSettings
from app.guardrails import normalize_whitespace
from app.schemas import (
    AI_DISCLOSURE_TEXT,
    ExtractClausesRequest,
    ExtractedClause,
    HsMatchRequest,
    HsMatchResponse,
    TranslateRequest,
    TranslateResponse,
)

_CLAUSE_REF_PATTERN = re.compile(r"\b(?:Clause|Section|Article|Art\.?)\s+\d+(?:\.\d+)*\b", re.IGNORECASE)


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


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.DOTALL).strip()
    return json.loads(cleaned)


class LLMProvider(ABC):
    """Abstract interface for AI worker LLM backends."""

    name: str

    @abstractmethod
    async def extract_clauses(self, request: ExtractClausesRequest) -> list[ExtractedClause]:
        """Extract structured tender clauses with verbatim citations."""

    @abstractmethod
    async def match_hs_code(self, request: HsMatchRequest) -> HsMatchResponse:
        """Propose HS and CPV codes for a cited tender requirement."""

    @abstractmethod
    async def translate(self, request: TranslateRequest) -> TranslateResponse:
        """Translate tender text between EN, FR, and AR while preserving clause refs."""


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

    async def match_hs_code(self, request: HsMatchRequest) -> HsMatchResponse:
        return HsMatchResponse(
            document_version_id=request.document_version_id,
            page_number=request.page_number,
            clause_ref=request.clause_ref,
            verbatim_quote=request.verbatim_quote,
            proposed_hs_code="8413.70",
            proposed_cpv_code="42122220-8",
            rationale=(
                "Matched centrifugal pump / liquid-handling equipment specification "
                f"from {request.clause_ref}."
            ),
            confidence=0.92,
            verification_status="VERIFIED",
            guardrail_reason=None,
            ai_disclosure=AI_DISCLOSURE_TEXT,
        )

    async def translate(self, request: TranslateRequest) -> TranslateResponse:
        detected = _CLAUSE_REF_PATTERN.findall(request.text)
        preserved = list(dict.fromkeys([*request.clause_refs, *detected]))
        prefixes = {
            "EN": "[EN]",
            "FR": "[FR Traduction]",
            "AR": "[AR ترجمة]",
        }
        prefix = prefixes[request.target_lang]
        translated = f"{prefix} {normalize_whitespace(request.text)}"
        return TranslateResponse(
            source_lang=request.source_lang,
            target_lang=request.target_lang,
            translated_text=translated,
            preserved_clause_refs=preserved,
            ai_disclosure=AI_DISCLOSURE_TEXT,
        )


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
                json={"model": self._model, "prompt": prompt, "stream": False, "format": "json"},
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

    async def match_hs_code(self, request: HsMatchRequest) -> HsMatchResponse:
        prompt = (
            "Return JSON with proposed_hs_code, proposed_cpv_code, rationale, confidence "
            f"for quote: {request.verbatim_quote}"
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
                    "generationConfig": {"responseMimeType": "application/json"},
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

    async def match_hs_code(self, request: HsMatchRequest) -> HsMatchResponse:
        prompt = (
            "Return JSON with proposed_hs_code, proposed_cpv_code, rationale, confidence "
            f"for quote: {request.verbatim_quote}"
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


def get_provider(worker_settings: AiWorkerSettings) -> LLMProvider:
    """Instantiate the configured LLMProvider."""
    if worker_settings.ai_provider == "offline_fixture":
        return OfflineFixtureProvider()
    if worker_settings.ai_provider == "ollama":
        return OllamaProvider(
            base_url=worker_settings.ollama_base_url,
            model=worker_settings.ollama_model,
        )
    if worker_settings.ai_provider == "gemini":
        return GeminiCloudProvider(
            api_key=worker_settings.gemini_api_key,
            model=worker_settings.gemini_model,
            max_calls_per_run=worker_settings.ai_worker_max_calls_per_run,
        )
    raise ValueError(f"Unsupported AI provider: {worker_settings.ai_provider}")
