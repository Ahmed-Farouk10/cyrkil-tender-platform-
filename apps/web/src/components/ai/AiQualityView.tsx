"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Button,
  DataTable,
  EmptyState,
  Field,
  PageHeader,
  Panel,
  Select,
  Skeleton,
  StatusBadge,
} from "@/components/ui";
import { getAiQuality } from "@/lib/bffClient";
import {
  BOAMP_NOTICES,
  CATEGORY_ORDER,
  categoryLabel,
  citedPages,
  filterRows,
  formatRate,
  headlineTiles,
  modeLabel,
  parseAiQualityPayload,
  RESULT_TONE,
  resultKey,
  resultLabel,
  type AiEvalRow,
  type AiQualityPayload,
  type HeadlineTile,
} from "@/lib/aiQuality";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { Locale } from "@/lib/types";

const COPY = {
  en: {
    title: "AI quality",
    purpose: "How the document Q&A is measured on real official tender notices, and the rule it must never break.",
    errorTitle: "The quality report could not be loaded",
    errorText: "The evaluation file is missing or unreadable. Try again after the next build.",
    retry: "Try again",
    tiles: {
      hallucination: {
        label: "Hallucination",
        line: "Claims shown to the user that their quote does not support. The rule: this must stay at zero.",
        counts: (n: number) => `${n} claims shown in total`,
      },
      abstention: {
        label: "No-answer questions abstained",
        line: "Questions the notices cannot answer, where the assistant said it did not know.",
        counts: (n: number) => `${n} questions of this kind`,
      },
      answerRecall: {
        label: "Answerable questions answered correctly",
        line: "Questions with an answer in the notice, answered with a quote that holds the fact.",
        counts: (n: number, of: number) => `${n} of ${of} answerable questions`,
      },
      citation: {
        label: "Citation accuracy",
        line: "Shown claims on answerable questions whose citation points at the right passage.",
        counts: (n: number, of: number) => `${n} of ${of} claims`,
      },
      retrieval: {
        label: "Right passage in the top 8",
        line: "Answerable questions where the correct page was among the 8 passages sent to the model.",
        counts: (of: number) => `Rate over ${of} answerable questions`,
      },
    },
    howTitle: "How it is measured",
    howBullets: {
      notices: (n: number) => `${n} official BOAMP notices (public procurement notices, licence Etalab 2.0):`,
      gold: (q: number, a: number, u: number) =>
        `${q} gold questions written from the documents and reviewed by the owner (${a} answerable, ${u} with no answer).`,
      replay: "Each answer is recorded once and replayed in CI, with zero new model usage.",
      gate: "CI fails if any shown claim is not supported by its quote.",
    },
    tableTitle: "Per question",
    filter: "Category",
    allCategories: "All categories",
    columns: {
      question: "Question",
      category: "Category",
      result: "Result",
      page: "Cited page",
    },
    caption: "Result for each evaluation question",
    footer: "Run",
    mode: "Mode",
    answeredBy: "Answered by",
    embeddings: "Embeddings",
  },
  fr: {
    title: "Qualité de l'IA",
    purpose:
      "Comment le Q&R sur documents est mesuré sur de vrais avis officiels, et la règle qu'il ne doit jamais enfreindre.",
    errorTitle: "Le rapport de qualité n'a pas pu être chargé",
    errorText: "Le fichier d'évaluation est absent ou illisible. Réessayez après le prochain build.",
    retry: "Réessayer",
    tiles: {
      hallucination: {
        label: "Hallucination",
        line: "Affirmations présentées à l'utilisateur que leur citation ne soutient pas. Cette valeur doit rester à zéro.",
        counts: (n: number) => `${n} affirmations présentées au total`,
      },
      abstention: {
        label: "Questions sans réponse : abstention",
        line: "Questions auxquelles les avis ne répondent pas, pour lesquelles l'assistant a dit ne pas savoir.",
        counts: (n: number) => `${n} questions de ce type`,
      },
      answerRecall: {
        label: "Questions avec réponse, bien répondues",
        line: "Questions dont la réponse figure dans l'avis, avec une citation qui contient le fait.",
        counts: (n: number, of: number) => `${n} sur ${of} questions avec réponse`,
      },
      citation: {
        label: "Exactitude des citations",
        line: "Affirmations présentées sur les questions avec réponse, dont la citation pointe le bon passage.",
        counts: (n: number, of: number) => `${n} sur ${of} affirmations`,
      },
      retrieval: {
        label: "Bon passage dans les 8 premiers",
        line: "Questions avec réponse où la bonne page figurait parmi les 8 passages envoyés au modèle.",
        counts: (of: number) => `Taux sur ${of} questions avec réponse`,
      },
    },
    howTitle: "Méthode de mesure",
    howBullets: {
      notices: (n: number) => `${n} avis officiels BOAMP (avis de marchés publics, licence Etalab 2.0) :`,
      gold: (q: number, a: number, u: number) =>
        `${q} questions de référence rédigées à partir des documents et validées par le responsable (${a} avec réponse, ${u} sans réponse).`,
      replay: "Chaque réponse est enregistrée une fois et rejouée en CI, sans aucun nouvel usage de modèle.",
      gate: "La CI échoue si une affirmation présentée n'est pas soutenue par sa citation.",
    },
    tableTitle: "Question par question",
    filter: "Catégorie",
    allCategories: "Toutes les catégories",
    columns: {
      question: "Question",
      category: "Catégorie",
      result: "Résultat",
      page: "Page citée",
    },
    caption: "Résultat pour chaque question d'évaluation",
    footer: "Exécution",
    mode: "Mode",
    answeredBy: "Réponses par",
    embeddings: "Embeddings",
  },
} as const;

function TileValue({ tile, locale }: { tile: HeadlineTile; locale: Locale }) {
  // Counts read "0 of 26" where the file records one; rates otherwise.
  if (tile.key === "hallucination" || tile.key === "abstention") {
    return <>{`${tile.count ?? "—"} of ${tile.of ?? "—"}`}</>;
  }
  return <>{formatRate(tile.rate, locale)}</>;
}

function Ready({ payload, locale }: { payload: AiQualityPayload; locale: Locale }) {
  const copy = COPY[locale];
  const { results, questions } = payload;
  const [category, setCategory] = useState<string>("all");
  const questionText = useMemo(() => new Map(questions.map((q) => [q.id, q.question])), [questions]);
  const tiles = headlineTiles(results);
  const gold = results.gold;

  const rows = filterRows(results.per_question, category);
  // Raw counts under each tile; retrieval has only a rate in the file, so its denominator is shown.
  const tileText = (tile: HeadlineTile): string => {
    const tiles = copy.tiles;
    switch (tile.key) {
      case "hallucination":
        return tiles.hallucination.counts(tile.of ?? 0);
      case "abstention":
        return tiles.abstention.counts(tile.of ?? 0);
      case "retrieval":
        return tiles.retrieval.counts(tile.of ?? 0);
      case "answerRecall":
        return tiles.answerRecall.counts(tile.count ?? 0, tile.of ?? 0);
      case "citation":
        return tiles.citation.counts(tile.count ?? 0, tile.of ?? 0);
    }
  };

  const columns = [
    {
      key: "question",
      header: copy.columns.question,
      cell: (row: AiEvalRow) => {
        const text = questionText.get(row.id) ?? row.id;
        return (
          <span title={text} className="block max-w-[44ch] truncate sm:max-w-[52ch]">
            {text}
          </span>
        );
      },
    },
    {
      key: "category",
      header: copy.columns.category,
      cell: (row: AiEvalRow) => categoryLabel(row.category, locale),
    },
    {
      key: "result",
      header: copy.columns.result,
      cell: (row: AiEvalRow) => {
        const key = resultKey(row);
        return (
          <StatusBadge
            code={`AI_EVAL_${key.toUpperCase()}`}
            label={resultLabel(key, locale)}
            tone={RESULT_TONE[key]}
          />
        );
      },
    },
    { key: "page", header: copy.columns.page, cell: (row: AiEvalRow) => citedPages(row) },
  ];

  return (
    <>
      <section aria-label={copy.title} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tiles.map((tile) => (
          <Panel key={tile.key} data-testid={`ai-quality-tile-${tile.key}`} className="p-4">
            <p className="text-sm font-semibold text-foreground">{copy.tiles[tile.key].label}</p>
            <p className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-foreground tabular-nums">
              <TileValue tile={tile} locale={locale} />
            </p>
            <p className="mt-2 text-sm text-secondary">{copy.tiles[tile.key].line}</p>
            <p className="mt-2 text-xs text-muted tabular-nums">{tileText(tile)}</p>
          </Panel>
        ))}
      </section>

      <Panel title={copy.howTitle}>
        <ul className="list-disc space-y-2 pl-5 text-sm text-secondary">
          <li>
            {copy.howBullets.notices(BOAMP_NOTICES.length)}{" "}
            {BOAMP_NOTICES.map((notice, index) => (
              <span key={notice.fixture}>
                {index > 0 ? ", " : null}
                <a
                  href={notice.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent-text underline-offset-2 hover:underline"
                >
                  {notice.notice}
                </a>
              </span>
            ))}
          </li>
          <li>{copy.howBullets.gold(gold.questions, gold.answerable, gold.unanswerable)}</li>
          <li>{copy.howBullets.replay}</li>
          <li>{copy.howBullets.gate}</li>
        </ul>
      </Panel>

      <Panel
        flush
        title={copy.tableTitle}
        actions={
          <Field id="ai-quality-category" label={copy.filter} className="min-w-48">
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="all">{copy.allCategories}</option>
              {CATEGORY_ORDER.map((key) => (
                <option key={key} value={key}>
                  {categoryLabel(key, locale)}
                </option>
              ))}
            </Select>
          </Field>
        }
      >
        <DataTable caption={copy.caption} columns={columns} rows={rows} rowKey={(row) => row.id} rowTestId={(row) => `ai-quality-row-${row.id}`} />
      </Panel>

      <p data-testid="ai-quality-footer" className="text-xs text-muted">
        {copy.footer}: {formatReadableDate(results.run_at, { locale, timeZone: "UTC" })} · {copy.mode}:{" "}
        {modeLabel(results.mode, locale)} · {copy.answeredBy}: {results.answered_by.join(", ")} ·{" "}
        {copy.embeddings}: {results.embedding_provider}
      </p>
    </>
  );
}

export function AiQualityView() {
  const { locale } = useI18n();
  const copy = COPY[locale];
  const [payload, setPayload] = useState<AiQualityPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let mounted = true;
    setFailed(false);
    void getAiQuality()
      .then((raw) => {
        if (!mounted) return;
        const parsed = parseAiQualityPayload(raw);
        if (parsed) setPayload(parsed);
        else setFailed(true);
      })
      .catch(() => {
        if (mounted) setFailed(true);
      });
    return () => {
      mounted = false;
    };
  }, [attempt]);

  return (
    <div data-testid="ai-quality-page" className="space-y-6">
      <PageHeader title={copy.title} description={copy.purpose} />
      {failed ? (
        <Panel>
          <EmptyState
            tone="error"
            title={copy.errorTitle}
            description={copy.errorText}
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setPayload(null);
                  setAttempt((n) => n + 1);
                }}
              >
                {copy.retry}
              </Button>
            }
          />
        </Panel>
      ) : payload ? (
        <Ready payload={payload} locale={locale} />
      ) : (
        <Panel>
          <Skeleton lines={4} className="h-12 w-full" />
        </Panel>
      )}
    </div>
  );
}
