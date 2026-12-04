// Self-check for the AI quality page: bundled copies match the eval files, headline values equal results.json,
// and row mapping labels every row. Run from the repo root: npx --yes tsx tests/ai_quality.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BOAMP_NOTICES,
  categoryLabel,
  CATEGORY_ORDER,
  citedPages,
  filterRows,
  formatRate,
  headlineTiles,
  modeLabel,
  parseAiQualityPayload,
  resultKey,
  resultLabel,
  type AiEvalResults,
  type AiEvalRow,
  type GoldQuestion,
} from "../apps/web/src/lib/aiQuality";

// The bundled copies must be the files the eval wrote, byte for byte.
const recorded = readFileSync("docs/ai-eval/results.json", "utf8");
assert.equal(readFileSync("apps/web/src/content/ai-eval/results.json", "utf8"), recorded, "bundled results.json is stale");
const results = JSON.parse(recorded) as AiEvalResults;

// results.json's gold sha256 predates the header-only edit in 243b035, so compare scored rows, not bytes.
const gold = readFileSync("tests/ai_eval/gold.jsonl");
const goldRows = gold
  .toString("utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as Record<string, unknown>)
  .filter((row) => typeof row.id === "string");
const questions = JSON.parse(readFileSync("apps/web/src/content/ai-eval/gold-questions.json", "utf8")) as GoldQuestion[];
assert.deepEqual(
  questions,
  goldRows.map(({ id, question, category, answerable }) => ({ id, question, category, answerable }))
);

// Sources: every bundled notice URL is in SOURCES.md, and the notices are the fixtures that ran.
const sources = readFileSync("tests/ai_eval/SOURCES.md", "utf8");
for (const notice of BOAMP_NOTICES) assert.ok(sources.includes(notice.url), `not in SOURCES.md: ${notice.url}`);
assert.deepEqual(BOAMP_NOTICES.map((n) => n.fixture).sort(), Object.keys(results.fixtures).sort());

// Headline tiles equal the file's values exactly.
const m = results.metrics;
const tiles = Object.fromEntries(headlineTiles(results).map((tile) => [tile.key, tile]));
assert.equal(tiles.hallucination.count, m.hallucination.failed_verification);
assert.equal(tiles.hallucination.of, m.hallucination.shown_claims);
assert.equal(tiles.hallucination.count, 0, "hallucination must be zero");
assert.equal(tiles.abstention.count, m.abstention.abstained);
assert.equal(tiles.abstention.of, m.abstention.unanswerable);
assert.equal(tiles.answerRecall.count, m.answer_recall.passed);
assert.equal(tiles.answerRecall.of, m.answer_recall.answerable);
assert.equal(tiles.answerRecall.rate, m.answer_recall.rate);
assert.equal(tiles.citation.count, m.citation_accuracy.correct);
assert.equal(tiles.citation.of, m.citation_accuracy.claims);
assert.equal(tiles.citation.rate, m.citation_accuracy.rate);
assert.equal(tiles.retrieval.rate, m.retrieval_recall["8"]);

// Rates are shown as recorded, to two decimals of a percent.
assert.equal(formatRate(m.answer_recall.rate, "en"), `${(m.answer_recall.rate * 100).toFixed(2)}%`);
assert.equal(formatRate(0.68, "en"), "68.00%");
assert.equal(formatRate(null, "en"), "—");

// Row mapping: every row gets a result and a readable category; counts agree with the metrics.
const rows: AiEvalRow[] = results.per_question;
for (const row of rows) {
  assert.notEqual(categoryLabel(row.category, "en"), row.category, `no label for category ${row.category}`);
}
const keys = rows.map((row) => resultKey(row));
assert.equal(keys.filter((k) => k === "pass").length, m.answer_recall.passed);
assert.equal(keys.filter((k) => k === "abstained").length, m.abstention.abstained);
assert.equal(
  CATEGORY_ORDER.reduce((sum, category) => sum + filterRows(rows, category).length, 0),
  rows.length
);

// Fixed mapping rules.
const row = (answerable: boolean, pass: boolean, contradicting = 0) => ({ answerable, pass, contradicting });
assert.equal(resultKey(row(true, true)), "pass");
assert.equal(resultKey(row(false, true)), "abstained");
assert.equal(resultKey(row(true, false, 1)), "off_target");
assert.equal(resultKey(row(true, false)), "fail");
assert.equal(resultKey(row(false, false)), "fail");
assert.equal(resultLabel("off_target", "en"), "Off target");
assert.equal(categoryLabel("unanswerable", "en"), "No answer in the documents");
assert.equal(categoryLabel("unknown_kind", "en"), "unknown_kind");
assert.equal(modeLabel("replay", "en"), "replayed (recorded answers)");

// Cited pages: unique, sorted; a dash when nothing is shown.
const claim = (...pages: number[]) => ({ citations: pages.map((page) => ({ page, quote: "q" })) });
assert.equal(citedPages({ ...rows[0], shown: [claim(3, 1), claim(3)] }), "1, 3");
assert.equal(citedPages({ ...rows[0], shown: [] }), "—");

// Payload guard: anything but the expected shape shows the error state.
assert.equal(parseAiQualityPayload(null), null);
assert.equal(parseAiQualityPayload({ results: {}, questions: [] }), null);
assert.notEqual(parseAiQualityPayload({ results, questions }), null);

console.log("ai_quality.check: ok");
