"""Document Q&A evaluation runner.

  --live    disabled: the former recorder does not enforce the required budget.
  --replay  reads recordings/ only (no network) and recomputes the same metrics.

Chunking, the answer schema, verify_claims and compose_answer are the app's own. Retrieval follows
DocumentQaService.ask: lexical candidates, semantic candidates, reciprocal rank fusion and the MIN_RELEVANCE gate.
Offline retrieval is in memory: the lexical score counts the distinct question words a passage holds (it is not
Postgres ts_rank), and the vectors come from the recordings.

Usage (from the repository root):
  uv run --project services/core-api python tests/ai_eval/run.py --replay
"""

import argparse
from datetime import UTC, datetime
import hashlib
import json
import math
import os
from pathlib import Path
import re
import sys
from typing import Any
import uuid

import httpx

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO / "services" / "core-api"))
sys.path.insert(0, str(HERE))

import metrics  # noqa: E402
from app.modules.document_qa.chunking import chunk_pages  # noqa: E402
from app.modules.document_qa.retrieval import lexical_query, reciprocal_rank_fusion  # noqa: E402
from app.modules.document_qa.schemas import ModelAnswer  # noqa: E402
from app.modules.document_qa.verifier import (  # noqa: E402
    MIN_RELEVANCE,
    Citation,
    Claim,
    compose_answer,
    missing_names,
    verify_claims,
)
from app.modules.items.documents import extract_text, text_pages  # noqa: E402

FIXTURES = HERE / "fixtures"
RECORDINGS = HERE / "recordings"
GOLD = HERE / "gold.jsonl"
SOURCES = HERE / "SOURCES.md"
RESULTS = REPO / "docs" / "ai-eval" / "results.json"

# Same values as DocumentQaService.
CANDIDATES = 20
PASSAGES = 8
EMBED_BATCH = 64
VECTOR_DECIMALS = 5
SEARCHED = "notice.pdf (version 1)"
# The model name each provider was asked with, taken from the environment the worker was started with.
MODEL_ENV = {
    "cloudflare": ("CLOUDFLARE_AI_MODEL", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"),
    "gemini": ("GEMINI_MODEL", "gemini-3.8-flash"),
}
_WORD = re.compile(r"[^\W_]+")


def load_pins() -> dict[str, str]:
    """fixture id -> sha256 of its notice.pdf, from the table in SOURCES.md."""
    text = SOURCES.read_text(encoding="utf-8")
    return dict(re.findall(r"^\|\s*(boamp-[\w-]+)\s*\|[^\n]*?\b([0-9a-f]{64})\b", text, re.MULTILINE))


def load_fixtures(pins: dict[str, str]) -> dict[str, dict[str, Any]]:
    """Each fixture's pages and chunks, from the app's own text extraction and chunker."""
    fixtures: dict[str, dict[str, Any]] = {}
    for folder in sorted(path for path in FIXTURES.iterdir() if path.is_dir()):
        data = (folder / "notice.pdf").read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if pins.get(folder.name) != digest:
            raise SystemExit(f"{folder.name}: notice.pdf does not match its sha256 in SOURCES.md")
        pages = text_pages(extract_text("notice.pdf", data))
        chunks = [
            {
                "id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"cyrkil-ai-eval:{folder.name}:{chunk.index}")),
                "index": chunk.index,
                "page": chunk.page,
                "clause_ref": chunk.clause_ref,
                "text": chunk.text,
            }
            for chunk in chunk_pages(pages)
        ]
        fixtures[folder.name] = {
            "sha256": digest,
            "pages": len(pages),
            "chunks": chunks,
            "by_id": {chunk["id"]: chunk for chunk in chunks},
        }
    return fixtures


def load_gold() -> list[dict[str, Any]]:
    items = []
    for line in GOLD.read_text(encoding="utf-8").splitlines():
        if line.strip():
            item = json.loads(line)
            if "_header" not in item:
                items.append(item)
    return items


def embed_live(client: httpx.Client, texts: list[str]) -> tuple[list[list[float]], str | None]:
    vectors: list[list[float]] = []
    provider = None
    for start in range(0, len(texts), EMBED_BATCH):
        response = client.post("/embed", json={"texts": texts[start : start + EMBED_BATCH]})
        response.raise_for_status()
        body = response.json()
        vectors.extend(body["vectors"])
        provider = body.get("provider") or provider
    if len(vectors) != len(texts):
        raise ValueError("embedding count does not match the texts")
    return [[round(x, VECTOR_DECIMALS) for x in vector] for vector in vectors], provider


def record_embeddings(client: httpx.Client, fixtures: dict[str, Any], gold: list[dict[str, Any]]) -> dict[str, Any]:
    """Vectors for every chunk and question. A failed call is recorded as failed; that side is then left out."""
    store: dict[str, Any] = {"embedding_provider": None, "chunks": {}, "questions": {}, "errors": {}}
    for fixture_id, fixture in fixtures.items():
        try:
            vectors, provider = embed_live(client, [chunk["text"] for chunk in fixture["chunks"]])
            store["chunks"][fixture_id] = {chunk["id"]: vector for chunk, vector in zip(fixture["chunks"], vectors)}
            store["embedding_provider"] = provider or store["embedding_provider"]
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            store["errors"][fixture_id] = type(exc).__name__
    for item in gold:
        try:
            (vector,), _ = embed_live(client, [item["question"]])
            store["questions"][item["id"]] = vector
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            store["questions"][item["id"]] = None
            store["errors"][item["id"]] = type(exc).__name__
    return store


def cosine(a: list[float], b: list[float]) -> float:
    norm = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(x * x for x in b))
    return sum(x * y for x, y in zip(a, b)) / norm if norm else 0.0


def retrieve(
    fixture: dict[str, Any], chunk_vectors: dict[str, list[float]], question_vector: list[float] | None, query: str
) -> tuple[list[str], int]:
    """Chunk ids fused best first, and the best lexical score (the MIN_RELEVANCE input)."""
    semantic: list[str] = []
    if chunk_vectors and question_vector is not None:
        ranked = sorted(
            fixture["chunks"],
            key=lambda chunk: (-cosine(question_vector, chunk_vectors[chunk["id"]]), chunk["index"]),
        )
        semantic = [chunk["id"] for chunk in ranked[:CANDIDATES]]
    terms = query.split(" | ") if query else []
    counts: dict[str, int] = {}
    for chunk in fixture["chunks"]:
        words = set(_WORD.findall(chunk["text"].lower()))
        hits = sum(1 for term in terms if term in words)
        if hits:
            counts[chunk["id"]] = hits
    lexical = sorted(
        counts,
        key=lambda cid: (-counts[cid], fixture["by_id"][cid]["page"], fixture["by_id"][cid]["index"]),
    )[:CANDIDATES]
    fused = [cid for cid, _ in reciprocal_rank_fusion([semantic, lexical])]
    best = max((counts[cid] for cid in lexical), default=0)
    return fused, best


def ask_live(client: httpx.Client, question: str, sources: list[str], fixture: dict[str, Any]) -> dict[str, Any]:
    payload = {
        "question": question,
        "passages": [
            {
                "chunk_id": cid,
                "page": fixture["by_id"][cid]["page"],
                "clause_ref": fixture["by_id"][cid]["clause_ref"],
                "text": fixture["by_id"][cid]["text"],
            }
            for cid in sources
        ],
    }
    try:
        response = client.post("/ask-documents", json=payload)
        response.raise_for_status()
        return {"passage_ids": sources, "body": response.json()}
    except (httpx.HTTPError, ValueError) as exc:
        return {"passage_ids": sources, "error": type(exc).__name__}


def evaluate(
    item: dict[str, Any],
    fixture: dict[str, Any],
    chunk_vectors: dict[str, list[float]],
    question_vector: list[float] | None,
    embedding_status: str,
    mode: str,
    recordings: dict[str, Any],
    client: httpx.Client | None,
) -> dict[str, Any]:
    fused, best = retrieve(fixture, chunk_vectors, question_vector, lexical_query(item["question"]))
    sources = fused[:PASSAGES]
    row: dict[str, Any] = {
        "id": item["id"],
        "fixture": item["fixture"],
        "category": item["category"],
        "answerable": item["answerable"],
        "expected": item["expected"],
        "embedding": embedding_status,
        "best_score": best,
        "retrieved_pages": [fixture["by_id"][cid]["page"] for cid in fused],
        "retrieved_spans": [
            {"page": fixture["by_id"][cid]["page"], "text": fixture["by_id"][cid]["text"]}
            for cid in fused
        ],
        "answered_by": None,
        "error": None,
        "kept": 0,
        "dropped": 0,
        "shown": [],
        "response_claims": [],
        "ui_shown": [],
        "shown_verify_failures": 0,
    }
    if not (sources and best >= MIN_RELEVANCE):
        composed = compose_answer([], [], best, SEARCHED, missing=[])
        return {**row, "status": composed.status, "answer": composed.text}

    if mode == "live":
        assert client is not None
        recordings[item["id"]] = ask_live(client, item["question"], sources, fixture)
    record = recordings.get(item["id"])

    def failed(reason: str) -> dict[str, Any]:
        composed = compose_answer([], [], best, SEARCHED, missing=[])
        return {**row, "status": "FAILED", "error": reason, "answer": composed.text}

    if record is None or record.get("passage_ids") != sources:
        return failed("no recording for these passages")
    if "error" in record:
        return failed(record["error"])
    try:
        model = ModelAnswer.model_validate(record["body"])
    except ValueError as exc:
        return failed(type(exc).__name__)

    retrieved = {uuid.UUID(cid): fixture["by_id"][cid]["text"] for cid in sources}
    claims = [
        Claim(
            text=claim.text.strip(),
            citations=tuple(Citation(chunk_id=c.chunk_id, quote=c.quote) for c in claim.citations),
        )
        for claim in model.claims
    ]
    verification = verify_claims(claims, retrieved)
    missing = missing_names(item["question"], list(retrieved.values()))
    composed = compose_answer(verification.kept, model.unanswered, best, SEARCHED, missing=missing)
    shown = [
        {
            "text": claim.text,
            "citations": [
                {"page": fixture["by_id"][str(c.chunk_id)]["page"], "quote": c.quote} for c in claim.citations
            ],
        }
        for claim in verification.kept
    ]
    return {
        **row,
        "status": composed.status,
        "answer": composed.text,
        "answered_by": model.provider or None,
        "kept": len(verification.kept),
        "dropped": verification.dropped,
        "shown": shown,
        "response_claims": shown if composed.status != "ABSTAINED" else [],
        # The Documents panel suppresses claims when the final status is abstained.
        "ui_shown": shown if composed.status != "ABSTAINED" else [],
        # Re-checking what is shown must reject nothing: the verifier already ran on it.
        "shown_verify_failures": verify_claims(verification.kept, retrieved).dropped,
    }


def read_json(path: Path) -> Any:
    if not path.exists():
        raise SystemExit(f"{path.relative_to(REPO)} is missing: run --live once to create the recordings")
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: Any, indent: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=indent, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")


def run(mode: str, out: Path) -> dict[str, Any]:
    if mode != "replay":
        raise SystemExit("Live recording is disabled; the budgeted recorder is not ready.")
    pins = load_pins()
    fixtures = load_fixtures(pins)
    gold = load_gold()
    client = None
    if mode == "live":
        client = httpx.Client(base_url=os.environ.get("AI_WORKER_URL", "http://127.0.0.1:8001"), timeout=60.0)
        embeddings = record_embeddings(client, fixtures, gold)
        recordings_file: dict[str, Any] = {"answers": {}}
    else:
        embeddings = read_json(RECORDINGS / "embeddings.json")
        recordings_file = read_json(RECORDINGS / "answers.json")
    recordings = recordings_file["answers"]

    rows = []
    for item in gold:
        fixture = fixtures[item["fixture"]]
        chunk_vectors = embeddings["chunks"].get(item["fixture"], {})
        question_vector = embeddings["questions"].get(item["id"])
        if not chunk_vectors:
            embedding_status = "NOT_EMBEDDED"
        else:
            embedding_status = "EMBEDDED" if question_vector is not None else "FTS_ONLY"
        row = evaluate(item, fixture, chunk_vectors, question_vector, embedding_status, mode, recordings, client)
        rows.append({**row, **metrics.score_row(row)})

    answered_by = sorted({row["answered_by"] for row in rows if row["answered_by"]})
    if mode == "live":
        models = {}
        for provider in answered_by:
            env_name, default = MODEL_ENV.get(provider, ("", ""))
            models[provider] = os.environ.get(env_name) or default
        recordings_file.update({"answered_by": answered_by, "models": models})
        write_json(RECORDINGS / "embeddings.json", embeddings, indent=None)
        write_json(RECORDINGS / "answers.json", recordings_file, indent=1)
    results = {
        "run_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "mode": mode,
        "answered_by": recordings_file.get("answered_by", answered_by),
        "models": recordings_file.get("models", {}),
        "embedding_provider": embeddings.get("embedding_provider"),
        "min_relevance": MIN_RELEVANCE,
        "passages_for_model": PASSAGES,
        "gold": {
            "file": "tests/ai_eval/gold.jsonl",
            "sha256": hashlib.sha256(GOLD.read_bytes()).hexdigest(),
            "questions": len(gold),
            "answerable": sum(1 for item in gold if item["answerable"]),
            "unanswerable": sum(1 for item in gold if not item["answerable"]),
        },
        "fixtures": {
            fixture_id: {"sha256": fixture["sha256"], "pages": fixture["pages"], "chunks": len(fixture["chunks"])}
            for fixture_id, fixture in fixtures.items()
        },
        "metrics": metrics.aggregate(rows),
        "per_question": rows,
    }
    write_json(out, results, indent=2)
    return results


def main(argv: list[str] | None = None) -> dict[str, Any]:
    parser = argparse.ArgumentParser(description="Run the document Q&A evaluation.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--live", action="store_true", help="disabled until a budgeted recorder is available")
    group.add_argument("--replay", action="store_true", help="use the recordings only (no network)")
    parser.add_argument("--out", type=Path, default=RESULTS, help="where to write the results JSON")
    args = parser.parse_args(argv)
    results = run("live" if args.live else "replay", args.out)
    print(json.dumps(results["metrics"], indent=2))
    return results


if __name__ == "__main__":
    main()
