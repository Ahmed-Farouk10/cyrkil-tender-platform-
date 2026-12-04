"""Document Q&A evaluation runner.

  --live    calls the ai-worker and records every response (embeddings, reranks, rewrites, answers) with its tokens and
            latency. Resumable: a rerun reuses what is recorded. Stops, keeping what it recorded, at --neuron-cap.
  --replay  reads the recordings only (no network) and recomputes the same metrics.

One question follows DocumentQaService.ask: fused candidates (20 per method), reranked, the best 6 given to the model,
verify_claims, compose_answer. A first pass that abstains is retried once with search keywords. Chunking, the claim
schema, the verifier, the reranker's ordering and the neuron rates are the app's own code.

Usage (from the repository root):
  uv run --project services/core-api python tests/ai_eval/run.py --replay
"""

import argparse
from datetime import UTC, datetime, timedelta
import hashlib
import json
import math
import os
from pathlib import Path
import re
import statistics
import sys
import time
from typing import Any
import uuid

import httpx

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO / "services" / "core-api"))
sys.path.insert(0, str(HERE))

import metrics  # noqa: E402
from app.modules.document_qa.budget import neurons_for  # noqa: E402
from app.modules.document_qa.chunking import chunk_pages  # noqa: E402
from app.modules.document_qa.retrieval import lexical_query, reciprocal_rank_fusion, rerank_order  # noqa: E402
from app.modules.document_qa.schemas import ModelAnswer  # noqa: E402
from app.modules.document_qa.verifier import (  # noqa: E402
    MIN_RELEVANCE,
    Citation,
    Claim,
    compose_answer,
    missing_names,
    unmatched_topics,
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
RERANK_TOP = 20
PASSAGES = 6
EMBED_BATCH = 64
VECTOR_DECIMALS = 5
SEARCHED = "notice.pdf (version 1)"
# The account's daily Workers AI budget: a live run stops here and keeps what it recorded.
DEFAULT_NEURON_CAP = 1500
# Live runs share production's free-tier neurons, so they run only right after the 00:00 UTC reset.
LIVE_WINDOW_END_HOUR = 6
BUDGET_SHARE = 0.8  # of the daily ceiling, read from core-api before a live run
_WORD = re.compile(r"[^\W_]+")


class BudgetReached(Exception):
    """A live run hit its neuron cap. Recordings so far are saved; a later run resumes from them."""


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


def cosine(a: list[float], b: list[float]) -> float:
    norm = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(x * x for x in b))
    return sum(x * y for x, y in zip(a, b)) / norm if norm else 0.0


def retrieve(
    fixture: dict[str, Any], chunk_vectors: dict[str, list[float]], question_vector: list[float] | None, query: str
) -> tuple[list[str], float]:
    """Chunk ids fused best first (both methods, 20 each), and the best lexical score (the MIN_RELEVANCE input)."""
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


class Context:
    """Where a pass gets its model responses: from the live ai-worker (and recorded), or from the recordings only."""

    def __init__(self, mode: str, client: httpx.Client | None, store: dict[str, Any], embeddings: dict[str, Any], cap: int):
        self.mode = mode
        self.client = client
        self.answers = store
        self.embeddings = embeddings
        self.cap = cap
        self.spent = 0  # neurons this live run has spent so far

    def _call(self, path: str, body: dict[str, Any]) -> tuple[dict[str, Any], int]:
        assert self.client is not None
        started = time.perf_counter()
        response = self.client.post(path, json=body, headers={"X-AI-Route": "primary"})
        response.raise_for_status()
        return response.json(), round((time.perf_counter() - started) * 1000)

    def charge(self, usage: dict[str, Any] | None) -> None:
        if not usage:
            return
        self.spent += neurons_for(usage["model"], usage["input_tokens"], usage["output_tokens"])
        if self.spent >= self.cap:
            raise BudgetReached(f"neuron cap {self.cap} reached this run")

    def _live_or_recorded(self, bucket: str, key: str, path: str, body: dict[str, Any], passages: list[str] | None = None):
        recorded = self.answers[bucket].get(key)
        if recorded is not None or self.mode == "replay":
            return recorded
        try:
            response, latency = self._call(path, body)
            record = {**response, "latency_ms": latency}
            record.setdefault("passage_ids", passages)
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            record = {"error": type(exc).__name__, "passage_ids": passages}
        self.answers[bucket][key] = record
        self.charge(record.get("usage"))
        return record

    def rerank(self, key: str, question: str, candidates: list[str], fixture: dict[str, Any]) -> dict[str, Any] | None:
        texts = [fixture["by_id"][cid]["text"] for cid in candidates]
        return self._live_or_recorded("reranks", key, "/rerank", {"question": question, "passages": texts}, candidates)

    def answer(self, key: str, question: str, sources: list[str], fixture: dict[str, Any]) -> dict[str, Any] | None:
        passages = [
            {
                "chunk_id": cid,
                "page": fixture["by_id"][cid]["page"],
                "clause_ref": fixture["by_id"][cid]["clause_ref"],
                "text": fixture["by_id"][cid]["text"],
            }
            for cid in sources
        ]
        return self._live_or_recorded("answers", key, "/ask-documents", {"question": question, "passages": passages}, sources)

    def rewrite(self, qid: str, question: str) -> dict[str, Any] | None:
        return self._live_or_recorded("rewrites", qid, "/rewrite-query", {"question": question})

    def keyword_vector(self, qid: str, keywords: str) -> list[float] | None:
        """The vector of the rewritten keywords, for the retry pass. Recorded with the keywords it was made from."""
        stored = self.embeddings["retry_questions"].get(qid)
        if stored is not None and stored.get("keywords") == keywords:
            return stored.get("vector")
        if self.mode == "replay":
            return None
        try:
            body, latency = self._call("/embed", {"texts": [keywords]})
            vector = body["vectors"][0]
            record = {"keywords": keywords, "vector": [round(x, VECTOR_DECIMALS) for x in vector], "usage": body.get("usage"), "latency_ms": latency}
        except (httpx.HTTPError, ValueError, KeyError, IndexError) as exc:
            record = {"keywords": keywords, "vector": None, "error": type(exc).__name__}
        self.embeddings["retry_questions"][qid] = record
        self.charge(record.get("usage"))
        return record["vector"]


def record_chunk_embeddings(ctx: Context, fixtures: dict[str, Any]) -> None:
    """Vectors for every chunk not recorded yet. A failed fixture is recorded as failed; its chunks fall back to words."""
    for fixture_id, fixture in fixtures.items():
        if fixture_id in ctx.embeddings["chunks"] or ctx.mode == "replay":
            continue
        try:
            vectors: list[list[float]] = []
            for start in range(0, len(fixture["chunks"]), EMBED_BATCH):
                body, _ = ctx._call("/embed", {"texts": [c["text"] for c in fixture["chunks"][start : start + EMBED_BATCH]]})
                vectors.extend(body["vectors"])
                ctx.embeddings["embedding_provider"] = body.get("provider") or ctx.embeddings["embedding_provider"]
                ctx.embeddings["neurons"] += _neurons(body.get("usage"))
                ctx.charge(body.get("usage"))
            if len(vectors) != len(fixture["chunks"]):
                raise ValueError("embedding count does not match the chunks")
            ctx.embeddings["chunks"][fixture_id] = {
                chunk["id"]: [round(x, VECTOR_DECIMALS) for x in vector] for chunk, vector in zip(fixture["chunks"], vectors)
            }
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            ctx.embeddings["errors"][fixture_id] = type(exc).__name__


def record_question_embeddings(ctx: Context, gold: list[dict[str, Any]]) -> None:
    for item in gold:
        if item["id"] in ctx.embeddings["questions"] or ctx.mode == "replay":
            continue
        try:
            body, _ = ctx._call("/embed", {"texts": [item["question"]]})
            ctx.embeddings["questions"][item["id"]] = [round(x, VECTOR_DECIMALS) for x in body["vectors"][0]]
            ctx.embeddings["neurons"] += _neurons(body.get("usage"))
            ctx.charge(body.get("usage"))
        except (httpx.HTTPError, ValueError, KeyError, IndexError) as exc:
            ctx.embeddings["questions"][item["id"]] = None
            ctx.embeddings["errors"][item["id"]] = type(exc).__name__


def _neurons(usage: dict[str, Any] | None) -> int:
    return neurons_for(usage["model"], usage["input_tokens"], usage["output_tokens"]) if usage else 0


def _calls_neurons(calls: list[dict[str, Any] | None]) -> tuple[int, int, int]:
    """(neurons, model calls, latency ms) of the recorded calls one question used."""
    neurons = calls_made = latency = 0
    for call in calls:
        if not call:
            continue
        latency += call.get("latency_ms", 0) or 0
        usage = call.get("usage")
        if usage:
            neurons += neurons_for(usage["model"], usage["input_tokens"], usage["output_tokens"])
            calls_made += usage.get("calls", 1)
    return neurons, calls_made, latency


def one_pass(ctx: Context, item: dict[str, Any], fixture: dict[str, Any], retrieval_text: str, question_vector, name: str) -> dict[str, Any]:
    """One pass: retrieve for `retrieval_text`, rerank by the question, answer, verify. Mirrors DocumentQaService._pass."""
    qid = item["id"]
    fused, best = retrieve(fixture, ctx_chunk_vectors(ctx, item), question_vector, lexical_query(retrieval_text))
    candidates = fused[:RERANK_TOP]
    calls: list[dict[str, Any] | None] = []
    scores = None
    if len(candidates) > 1:
        rerank = ctx.rerank(f"{qid}|{name}", item["question"], candidates, fixture)
        calls.append(rerank)
        if rerank and rerank.get("scores") is not None and rerank.get("passage_ids") == candidates:
            scores = rerank["scores"]
    ordered = rerank_order(candidates, scores)
    sources = ordered[:PASSAGES]
    row: dict[str, Any] = {
        "retrieved_pages": [fixture["by_id"][cid]["page"] for cid in ordered],
        "best": best,
        "sources": sources,
        "kept": [],
        "dropped": 0,
        "unanswered": [],
        "answered_by": None,
        "failed": False,
        "error": None,
        "calls": calls,
    }
    if not (sources and best >= MIN_RELEVANCE):
        return row

    answer = ctx.answer(f"{qid}|{name}", item["question"], sources, fixture)
    calls.append(answer)
    if answer is None or answer.get("passage_ids") != sources:
        row.update(failed=True, error="no recording for these passages")
        return row
    if "error" in answer or "claims" not in answer:
        row.update(failed=True, error=answer.get("error", "no answer"))
        return row
    try:
        model = ModelAnswer.model_validate(answer)
    except ValueError as exc:
        row.update(failed=True, error=type(exc).__name__)
        return row

    retrieved = {uuid.UUID(cid): fixture["by_id"][cid]["text"] for cid in sources}
    claims = [
        Claim(
            text=claim.display_text().strip(),
            citations=tuple(Citation(chunk_id=c.chunk_id, quote=c.quote) for c in claim.citations),
        )
        for claim in model.claims
    ]
    verification = verify_claims(claims, retrieved)
    row.update(
        kept=verification.kept,
        dropped=verification.dropped,
        unanswered=list(model.unanswered),
        answered_by=model.provider or None,
        retrieved=retrieved,
    )
    return row


def ctx_chunk_vectors(ctx: Context, item: dict[str, Any]) -> dict[str, list[float]]:
    return ctx.embeddings["chunks"].get(item["fixture"], {})


def evaluate(item: dict[str, Any], fixture: dict[str, Any], ctx: Context) -> dict[str, Any]:
    qid = item["id"]
    chunk_vectors = ctx_chunk_vectors(ctx, item)
    question_vector = ctx.embeddings["questions"].get(qid)
    if not chunk_vectors:
        embedding_status = "NOT_EMBEDDED"
    else:
        embedding_status = "EMBEDDED" if question_vector is not None else "FTS_ONLY"

    first = one_pass(ctx, item, fixture, item["question"], question_vector, "first")
    final = first
    retried = False
    calls: list[dict[str, Any] | None] = list(first["calls"])
    abstained = not first["failed"] and (not first["kept"] or first["best"] < MIN_RELEVANCE)
    if abstained:
        rewrite = ctx.rewrite(qid, item["question"])
        calls.append(rewrite)
        keywords = str((rewrite or {}).get("keywords") or "").strip()
        if keywords:
            vector = ctx.keyword_vector(qid, keywords)
            retry_record = ctx.embeddings["retry_questions"].get(qid)
            if retry_record:
                calls.append(retry_record)
            if vector is not None:
                final = one_pass(ctx, item, fixture, keywords, vector, "retry")
                calls.extend(final["calls"])
                retried = True
                # The retry's own model answer is what counts; its rerank and answer are priced above.

    row: dict[str, Any] = {
        "id": qid,
        "fixture": item["fixture"],
        "category": item["category"],
        "answerable": item["answerable"],
        "expected": item["expected"],
        "embedding": embedding_status,
        "best_score": final["best"],
        "retrieved_pages": final["retrieved_pages"],
        "answered_by": final["answered_by"],
        "error": None,
        "kept": len(final["kept"]),
        "dropped": final["dropped"],
        "retried": retried,
        "shown": [],
        "shown_verify_failures": 0,
    }
    neurons, calls_made, latency = _calls_neurons(calls)
    row.update(neurons=neurons, calls=calls_made, latency_ms=latency)

    if final["failed"]:
        composed = compose_answer([], [], final["best"], SEARCHED, missing=[])
        return {**row, "status": "FAILED", "error": final["error"], "answer": composed.text}

    missing = [
        *missing_names(item["question"], [fixture["by_id"][cid]["text"] for cid in final["sources"]]),
        *unmatched_topics(item["question"], final["kept"]),
    ]
    composed = compose_answer(
        final["kept"], final["unanswered"] if final["kept"] else [], final["best"], SEARCHED, missing=missing
    )
    shown = [
        {
            "text": claim.text,
            "citations": [{"page": fixture["by_id"][str(c.chunk_id)]["page"], "quote": c.quote} for c in claim.citations],
        }
        for claim in final["kept"]
    ]
    retrieved = final.get("retrieved", {})
    return {
        **row,
        "status": composed.status,
        "answer": composed.text,
        "shown": shown,
        # Re-checking what is shown must reject nothing: the verifier already ran on it.
        "shown_verify_failures": verify_claims(final["kept"], retrieved).dropped if retrieved else 0,
    }


def read_json(path: Path) -> Any:
    if not path.exists():
        raise SystemExit(f"{path.relative_to(REPO)} is missing: run --live once to create the recordings")
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: Any, indent: int | None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=indent, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")


def _percentile(values: list[float], fraction: float) -> int | None:
    if not values:
        return None
    ordered = sorted(values)
    return round(ordered[min(len(ordered) - 1, int(round(fraction * (len(ordered) - 1))))])


def run(mode: str, out: Path, recordings_dir: Path, cap: int) -> dict[str, Any]:
    pins = load_pins()
    fixtures = load_fixtures(pins)
    gold = load_gold()
    client = None
    embeddings: dict[str, Any] = {"embedding_provider": None, "chunks": {}, "questions": {}, "retry_questions": {}, "errors": {}, "neurons": 0}
    store: dict[str, Any] = {"reranks": {}, "rewrites": {}, "answers": {}}
    if mode == "live":
        if (recordings_dir / "embeddings.json").exists():
            embeddings.update(read_json(recordings_dir / "embeddings.json"))
        if (recordings_dir / "answers.json").exists():
            store.update({k: v for k, v in read_json(recordings_dir / "answers.json").items() if k in store})
        client = httpx.Client(base_url=os.environ.get("AI_WORKER_URL", "http://127.0.0.1:8001"), timeout=60.0)
    else:
        embeddings = read_json(recordings_dir / "embeddings.json")
        store = read_json(recordings_dir / "answers.json")
    ctx = Context(mode, client, store, embeddings, cap)

    if mode == "live":
        try:
            record_chunk_embeddings(ctx, fixtures)
            record_question_embeddings(ctx, gold)
            rows = []
            for item in gold:
                rows.append(evaluate(item, fixtures[item["fixture"]], ctx))
                write_json(recordings_dir / "embeddings.json", embeddings, indent=None)
                write_json(recordings_dir / "answers.json", store, indent=1)
        except BudgetReached as exc:
            write_json(recordings_dir / "embeddings.json", embeddings, indent=None)
            write_json(recordings_dir / "answers.json", store, indent=1)
            raise SystemExit(f"{exc}. Recordings saved in {recordings_dir.relative_to(REPO)}; rerun to resume.") from exc
        write_json(recordings_dir / "embeddings.json", embeddings, indent=None)
        write_json(recordings_dir / "answers.json", store, indent=1)
    else:
        rows = [evaluate(item, fixtures[item["fixture"]], ctx) for item in gold]

    rows = [{**row, **metrics.score_row(row)} for row in rows]
    usage_models = sorted(
        {
            call["usage"]["model"]
            for bucket in store.values()
            for call in bucket.values()
            if isinstance(call, dict) and call.get("usage")
        }
        | {entry["usage"]["model"] for entry in embeddings["retry_questions"].values() if entry.get("usage")}
    )
    answered_by = sorted({row["answered_by"] for row in rows if row["answered_by"]})
    latencies = [row["latency_ms"] for row in rows if row["latency_ms"]]
    total_neurons = sum(row["neurons"] for row in rows)
    results = {
        "run_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "mode": mode,
        "answered_by": answered_by,
        "models": usage_models,
        "embedding_provider": embeddings.get("embedding_provider"),
        "min_relevance": MIN_RELEVANCE,
        "passages_for_model": PASSAGES,
        "rerank_top": RERANK_TOP,
        "retried_questions": sum(1 for row in rows if row["retried"]),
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
        "cost": {
            "neurons_answers": total_neurons,
            "neurons_per_question": round(total_neurons / len(rows), 1) if rows else None,
            "calls_per_question": round(sum(row["calls"] for row in rows) / len(rows), 2) if rows else None,
            "neurons_indexing": embeddings.get("neurons", 0),
        },
        "latency_ms": {"p50": _percentile(latencies, 0.5), "p90": _percentile(latencies, 0.9), "measured_questions": len(latencies)},
        "per_question": rows,
    }
    write_json(out, results, indent=2)
    return results


def window_error(now: datetime) -> str | None:
    """None inside the live window (00:00 to 06:00 UTC, right after the free-tier reset); otherwise why not and when."""
    if now.hour < LIVE_WINDOW_END_HOUR:
        return None
    nxt = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return (
        f"Live evals run only 00:00-{LIVE_WINDOW_END_HOUR:02d}:00 UTC (now {now:%H:%M} UTC). "
        f"Next window: {nxt:%Y-%m-%d %H:%M} UTC. Pass --force-live to override."
    )


def budget_error(core_api_url: str | None, tenant_id: str, cap: int) -> str | None:
    """Refuses a live run that would take today's core-api spend past 80% of the daily budget. The runner's own calls
    are not in that count until they go through core-api; the window and the cap are the other limits."""
    if not core_api_url:
        print("No core-api URL: budget guard not checked; relying on the window and the cap.")
        return None
    try:
        body = httpx.get(f"{core_api_url}/api/v1/ai/usage", headers={"X-Tenant-ID": tenant_id}, timeout=10).json()
    except httpx.HTTPError as exc:
        print(f"core-api not reachable ({type(exc).__name__}): budget guard not checked; relying on the window and the cap.")
        return None
    used, ceiling = body["neurons_used"], body["ceiling"]
    if used + cap > BUDGET_SHARE * ceiling:
        return f"Refused: {used} neurons used today; a {cap}-neuron run would pass 80% of the {ceiling} daily budget."
    return None


def main(argv: list[str] | None = None) -> dict[str, Any]:
    from app.seed.trial_seed import TENANT_CYRKIL_ID

    parser = argparse.ArgumentParser(description="Run the document Q&A evaluation.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--live", action="store_true", help="call the ai-worker and record its responses")
    group.add_argument("--replay", action="store_true", help="use the recordings only (no network)")
    parser.add_argument("--force-live", action="store_true", help="run live outside the 00:00-06:00 UTC window")
    parser.add_argument("--out", type=Path, default=RESULTS, help="where to write the results JSON")
    parser.add_argument("--recordings", type=Path, default=RECORDINGS, help="folder of recordings to read or write")
    parser.add_argument("--neuron-cap", type=int, default=DEFAULT_NEURON_CAP, help="stop a live run at this many neurons")
    parser.add_argument("--core-api-url", default=os.environ.get("CORE_API_URL"), help="for the budget guard")
    parser.add_argument("--tenant-id", default=str(TENANT_CYRKIL_ID), help="tenant whose usage view is read")
    args = parser.parse_args(argv)
    if args.live and not args.force_live:
        error = window_error(datetime.now(UTC)) or budget_error(args.core_api_url, args.tenant_id, args.neuron_cap)
        if error:
            print(error)
            raise SystemExit(2)
    results = run("live" if args.live else "replay", args.out, args.recordings, args.neuron_cap)
    print(json.dumps({"metrics": results["metrics"], "cost": results["cost"], "latency_ms": results["latency_ms"]}, indent=2))
    if args.live:
        spent = results["cost"]["neurons_answers"] + results["cost"]["neurons_indexing"]
        print(f"Neurons spent by this run: {spent} (cap {args.neuron_cap}).")
    return results


if __name__ == "__main__":
    main()
