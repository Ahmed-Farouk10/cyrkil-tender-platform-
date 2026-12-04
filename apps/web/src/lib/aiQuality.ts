import type { Locale } from "./types";

// Read-only view of docs/ai-eval/results.json (bundled as src/content/ai-eval/results.json).
// The UI displays these values; it never recomputes them. Mapping below only labels rows.

export interface AiEvalRow {
  id: string;
  fixture: string;
  answerable: boolean;
  category: string;
  status: string;
  pass: boolean;
  contradicting: number;
  error: string | null;
  expected: { page: number } | null;
  shown: { citations: { page: number; quote: string }[] }[];
}

export interface AiEvalResults {
  run_at: string;
  mode: string;
  answered_by: string[];
  embedding_provider: string;
  models: Record<string, string>;
  fixtures: Record<string, unknown>;
  gold: { questions: number; answerable: number; unanswerable: number; sha256: string };
  metrics: {
    hallucination: { shown_claims: number; failed_verification: number; rate: number | null };
    abstention: { unanswerable: number; abstained: number };
    answer_recall: { answerable: number; passed: number; rate: number | null };
    citation_accuracy: { claims: number; correct: number; rate: number | null };
    retrieval_recall: Record<string, number | null>;
  };
  per_question: AiEvalRow[];
}

/** One gold question, from tests/ai_eval/gold.jsonl (the results file holds no question text). */
export interface GoldQuestion {
  id: string;
  question: string;
  category: string;
  answerable: boolean;
}

export interface AiQualityPayload {
  results: AiEvalResults;
  questions: GoldQuestion[];
}

/** Null when the payload is not the expected shape, so the page shows its error state. */
export function parseAiQualityPayload(value: unknown): AiQualityPayload | null {
  if (typeof value !== "object" || value === null) return null;
  const { results, questions } = value as Partial<AiQualityPayload>;
  if (!results?.metrics || !Array.isArray(results.per_question) || !Array.isArray(questions)) return null;
  return { results, questions };
}

export type ResultKey = "pass" | "abstained" | "off_target" | "fail";

/** Answerable and passed: Pass. No-answer question correctly abstained: Abstained. A shown claim
 *  contradicts the gold fact: Off target. Anything else: Fail. */
export function resultKey(row: Pick<AiEvalRow, "answerable" | "pass" | "contradicting">): ResultKey {
  if (row.pass) return row.answerable ? "pass" : "abstained";
  return row.contradicting > 0 ? "off_target" : "fail";
}

const RESULT_LABEL: Record<ResultKey, Record<Locale, string>> = {
  pass: { en: "Pass", fr: "Réussi" },
  abstained: { en: "Abstained", fr: "Abstention" },
  off_target: { en: "Off target", fr: "Hors cible" },
  fail: { en: "Fail", fr: "Échec" },
};

export const RESULT_TONE: Record<ResultKey, "success" | "caution" | "critical"> = {
  pass: "success",
  abstained: "success",
  off_target: "caution",
  fail: "critical",
};

export function resultLabel(key: ResultKey, locale: Locale): string {
  return RESULT_LABEL[key][locale];
}

export const CATEGORY_ORDER = [
  "answerable",
  "unanswerable",
  "adversarial_near_number",
  "adversarial_other_document",
  "adversarial_false_premise",
] as const;

const CATEGORY_LABEL: Record<string, Record<Locale, string>> = {
  answerable: { en: "Answerable", fr: "Réponse dans le document" },
  unanswerable: { en: "No answer in the documents", fr: "Pas de réponse dans le document" },
  adversarial_near_number: { en: "Trap: near-miss number", fr: "Piège : chiffre proche" },
  adversarial_other_document: { en: "Trap: answer in another notice", fr: "Piège : réponse dans un autre avis" },
  adversarial_false_premise: { en: "Trap: false premise", fr: "Piège : prémisse fausse" },
};

/** Unknown categories show their raw key rather than a wrong label. */
export function categoryLabel(category: string, locale: Locale): string {
  return CATEGORY_LABEL[category]?.[locale] ?? category;
}

export function modeLabel(mode: string, locale: Locale): string {
  if (mode === "replay") return locale === "fr" ? "rejoué (réponses enregistrées)" : "replayed (recorded answers)";
  if (mode === "record") return locale === "fr" ? "enregistré (appel réel)" : "recorded (live run)";
  return mode;
}

export function filterRows(rows: AiEvalRow[], category: string): AiEvalRow[] {
  return category === "all" ? rows : rows.filter((row) => row.category === category);
}

/** Pages the shown claims cite, e.g. "1, 3". "—" when nothing is shown. */
export function citedPages(row: AiEvalRow): string {
  const pages = [...new Set(row.shown.flatMap((claim) => claim.citations.map((c) => c.page)))].sort((a, b) => a - b);
  return pages.length ? pages.join(", ") : "—";
}

/** A fraction from results.json shown as a percentage with two decimals (exact for four-decimal rates). */
export function formatRate(rate: number | null, locale: Locale): string {
  if (rate === null) return "—";
  const number = new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rate * 100);
  return `${number}%`;
}

export interface HeadlineTile {
  key: "hallucination" | "abstention" | "answerRecall" | "citation" | "retrieval";
  /** Raw counts as recorded; null when results.json does not record one. */
  count: number | null;
  of: number | null;
  rate: number | null;
}

/** The five headline tiles, read straight from `metrics`. */
export function headlineTiles(results: AiEvalResults): HeadlineTile[] {
  const m = results.metrics;
  return [
    {
      key: "hallucination",
      count: m.hallucination.failed_verification,
      of: m.hallucination.shown_claims,
      rate: m.hallucination.rate,
    },
    { key: "abstention", count: m.abstention.abstained, of: m.abstention.unanswerable, rate: null },
    { key: "answerRecall", count: m.answer_recall.passed, of: m.answer_recall.answerable, rate: m.answer_recall.rate },
    { key: "citation", count: m.citation_accuracy.correct, of: m.citation_accuracy.claims, rate: m.citation_accuracy.rate },
    // results.json records only the rate here; its denominator is the answerable count.
    { key: "retrieval", count: null, of: m.answer_recall.answerable, rate: m.retrieval_recall["8"] ?? null },
  ];
}

/** The notices behind the eval, from tests/ai_eval/SOURCES.md. */
export const BOAMP_NOTICES: { fixture: string; notice: string; url: string }[] = [
  { fixture: "boamp-25-111815", notice: "BOAMP 25-111815", url: "https://www.boamp.fr/telechargements/FILES/PDF/2025/10/25-111815.pdf" },
  { fixture: "boamp-25-37720", notice: "BOAMP 25-37720", url: "https://www.boamp.fr/telechargements/FILES/PDF/2025/04/25-37720.pdf" },
  { fixture: "boamp-26-104989", notice: "BOAMP 26-104989", url: "https://www.boamp.fr/telechargements/FILES/PDF/2026/10/26-104989.pdf" },
  { fixture: "boamp-26-35389", notice: "BOAMP 26-35389", url: "https://www.boamp.fr/telechargements/FILES/PDF/2026/04/26-35389.pdf" },
  { fixture: "boamp-26-64087", notice: "BOAMP 26-64087", url: "https://www.boamp.fr/telechargements/FILES/PDF/2026/06/26-64087.pdf" },
  { fixture: "boamp-26-74324", notice: "BOAMP 26-74324", url: "https://www.boamp.fr/telechargements/FILES/PDF/2026/07/26-74324.pdf" },
];
