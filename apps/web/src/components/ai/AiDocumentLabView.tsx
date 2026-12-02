"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  FileText,
  Languages,
  ShieldAlert,
  Sparkles,
  Tag,
} from "lucide-react";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import {
  aiExtractClauses,
  aiMatchHsCode,
  aiTranslateText,
  getAiWorkerHealth,
} from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type {
  AiExtractClausesResponse,
  AiHsMatchResponse,
  AiTranslateResponse,
  AiWorkerHealthResponse,
  TenderSummaryItem,
} from "@/lib/types";

const DEMO_DOC_ID = "55555555-5555-4555-8555-555555555501";

const PRESETS = [
  {
    id: "pumps",
    label: "Sewage Pumps (IE4)",
    text: "Clause 1.1: Supply 45 Municipal Submersible Sewage Pumping Units, 75 kW separately testable motor assemblies. Clause 2.4: All 75 kW motors shall conform to IEC 60034-30-1 IE4 efficiency and carry valid ISO 9001:2015 and CE Machinery Directive 2006/42/EC certificates.",
  },
  {
    id: "electronics",
    label: "Grid Electronics",
    text: "Section 3.2: Supply 120 smart grid SCADA telemetry RTU controllers with IEC 61850 compliance and IP66 enclosures. Delivery within 60 calendar days of PO to Lyon substation.",
  },
  {
    id: "medical",
    label: "Hospital Imaging",
    text: "Article 4.1: Supply 2 1.5T MRI superconducting diagnostic imaging systems including RF shielding cage and 5-year full-risk preventive maintenance.",
  },
];

function buildActiveSummary(activeTender?: TenderSummaryItem): string | null {
  if (!activeTender || activeTender.is_simulated_seed) return null;
  return `Notice ${activeTender.external_ref} (${activeTender.source_portal} · ${activeTender.buyer_country}) — Buyer: ${activeTender.buyer_name}. Requirement: ${activeTender.title}`;
}

export function AiDocumentLabView({
  activeTender,
  activeTenderTitle,
}: {
  activeTender?: TenderSummaryItem;
  activeTenderTitle?: string;
}) {
  const { locale } = useI18n();
  const [health, setHealth] = useState<AiWorkerHealthResponse | null>(null);
  const [activeTool, setActiveTool] = useState<"extract" | "hs" | "translate">(
    "extract"
  );

  const initialSummary = buildActiveSummary(activeTender);

  // Tool 1: Clause Extractor
  const [sourceText, setSourceText] = useState(initialSummary ?? PRESETS[0].text);
  const [extractResult, setExtractResult] =
    useState<AiExtractClausesResponse | null>(null);
  const [extractLoading, setExtractLoading] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  // Tool 2: HS/CPV Matcher + Guardrail Demo
  const [hsSourceText, setHsSourceText] = useState(
    initialSummary ??
      "Supply 45 Municipal Submersible Sewage Pumping Units, 75 kW separately testable motor assemblies conforming to IEC 60034-30-1 IE4."
  );
  const [hsQuote, setHsQuote] = useState(
    activeTender && !activeTender.is_simulated_seed
      ? activeTender.title.slice(0, 120)
      : "45 Municipal Submersible Sewage Pumping Units, 75 kW"
  );
  const [hsResult, setHsResult] = useState<AiHsMatchResponse | null>(null);
  const [hsLoading, setHsLoading] = useState(false);
  const [hsError, setHsError] = useState<string | null>(null);
  const [lastTestedQuote, setLastTestedQuote] = useState<{
    quote: string;
    isSyntheticTest: boolean;
  } | null>(null);

  // Tool 3: Translator
  const [trText, setTrText] = useState(
    activeTender && !activeTender.is_simulated_seed
      ? `Notice ${activeTender.external_ref}: ${activeTender.title} — Buyer: ${activeTender.buyer_name} (${activeTender.buyer_country}).`
      : "Clause 2.4: Factories must hold valid ISO 9001:2015 and IEC 60034-30-1 IE4 certification through the 120-day bid validity period."
  );
  const [sourceLang, setSourceLang] = useState<"EN" | "FR" | "AR">("EN");
  const [targetLang, setTargetLang] = useState<"EN" | "FR" | "AR">("AR");
  const [trResult, setTrResult] = useState<AiTranslateResponse | null>(null);
  const [trLoading, setTrLoading] = useState(false);
  const [trError, setTrError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  function copyWithFeedback(key: string, text: string) {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  useEffect(() => {
    void getAiWorkerHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    if (activeTender && !activeTender.is_simulated_seed) {
      const summary = `Notice ${activeTender.external_ref} (${activeTender.source_portal} · ${activeTender.buyer_country}) — Buyer: ${activeTender.buyer_name}. Requirement: ${activeTender.title}`;
      setSourceText(summary);
      setHsSourceText(summary);
      setHsQuote(activeTender.title.slice(0, 120));
      setTrText(
        `Notice ${activeTender.external_ref}: ${activeTender.title} — Buyer: ${activeTender.buyer_name} (${activeTender.buyer_country}).`
      );
      setExtractResult(null);
      setHsResult(null);
      setTrResult(null);
    }
  }, [activeTender]);

  async function handleExtract() {
    setExtractLoading(true);
    setExtractError(null);
    try {
      const res = await aiExtractClauses({
        document_version_id: DEMO_DOC_ID,
        source_pages: { 1: sourceText },
      });
      setExtractResult(res);
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : "Extraction failed");
    } finally {
      setExtractLoading(false);
    }
  }

  async function handleHsMatch(quoteOverride?: string) {
    const activeQuote = quoteOverride ?? hsQuote;
    setHsLoading(true);
    setHsError(null);
    setLastTestedQuote({
      quote: activeQuote,
      isSyntheticTest: Boolean(quoteOverride),
    });
    try {
      const res = await aiMatchHsCode({
        document_version_id: DEMO_DOC_ID,
        page_number: 1,
        clause_ref: "Clause 1.1",
        verbatim_quote: activeQuote,
        source_text: hsSourceText,
      });
      setHsResult(res);
    } catch (err) {
      setHsError(err instanceof Error ? err.message : "HS matching failed");
    } finally {
      setHsLoading(false);
    }
  }

  async function handleTranslate() {
    setTrLoading(true);
    setTrError(null);
    try {
      const res = await aiTranslateText({
        text: trText,
        source_lang: sourceLang,
        target_lang: targetLang,
        clause_refs: ["Clause 2.4"],
      });
      setTrResult(res);
    } catch (err) {
      setTrError(err instanceof Error ? err.message : "Translation failed");
    } finally {
      setTrLoading(false);
    }
  }

  const activeProvider = health?.ai_worker?.provider ?? "checking…";
  const isOfflineFixture =
    activeProvider.toLowerCase() === "offline_fixture" ||
    extractResult?.provider?.toLowerCase() === "offline_fixture";

  return (
    <div className="space-y-5" data-testid="ai-document-lab-view">
      {isOfflineFixture ? (
        <div
          role="status"
          data-testid="ai-offline-fixture-banner"
          className="flex items-start gap-2.5 rounded-lg border border-caution/35 bg-caution/10 px-4 py-3 text-xs text-caution"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <strong className="font-semibold">
              {locale === "fr"
                ? "Sortie de démonstration : réponses prédéfinies, pas une vraie IA."
                : "Demo output: canned, not real AI."}
            </strong>{" "}
            <span>
              {locale === "fr"
                ? "ai-worker fonctionne avec offline_fixture ; les résultats sont des exemples statiques et non une inférence en direct."
                : "ai-worker is running with offline_fixture; responses are static demo fixtures rather than live model inference."}
            </span>
          </div>
        </div>
      ) : null}

      {/* Executive Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-raised px-2 py-0.5 font-mono text-[10px] font-semibold text-secondary uppercase">
              <Cpu className="h-3 w-3 text-primary" aria-hidden="true" />
              PROVIDER: {activeProvider.toUpperCase()}
            </span>
            {activeTender ? (
              <span
                data-testid="ai-lab-active-tender"
                className="inline-flex items-center gap-1.5 rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-primary uppercase"
              >
                Active Tender: {activeTender.external_ref}
              </span>
            ) : null}
            <AiDisclosureBadge compact />
          </div>
          <h1 className="font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {locale === "fr"
              ? "Labo IA Documentaire"
              : "AI Document Lab"}
          </h1>
          <p className="max-w-3xl text-xs leading-relaxed text-muted">
            {locale === "fr"
              ? "L'IA s'exécute dans un worker isolé avec garde-fous déterministes (citations mot pour mot + seuil 0,80). Aucune décision de prix, conformité ou export n'est confiée au LLM."
              : "Runs inside an isolated sidecar with deterministic citation & confidence guardrails (exact verbatim verification + 0.80 threshold). Zero LLM decisions touch compliance, pricing, or export gates."}
          </p>
        </div>
      </div>

      {/* Segmented 3-Tab Workbench */}
      <div
        role="tablist"
        aria-label="AI Document Workbench"
        className="inline-flex flex-wrap rounded-lg border border-border bg-surface-raised p-1 text-xs font-medium"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTool === "extract"}
          onClick={() => setActiveTool("extract")}
          className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 transition-colors ${
            activeTool === "extract"
              ? "bg-surface text-foreground shadow-sm"
              : "text-secondary hover:text-foreground"
          }`}
        >
          <FileText className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>{locale === "fr" ? "Extraction de Clauses" : "Clause Extraction"}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTool === "hs"}
          onClick={() => setActiveTool("hs")}
          className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 transition-colors ${
            activeTool === "hs"
              ? "bg-surface text-foreground shadow-sm"
              : "text-secondary hover:text-foreground"
          }`}
        >
          <Tag className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>{locale === "fr" ? "SH / CPV & Garde-Fou" : "HS/CPV & Guardrail"}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTool === "translate"}
          onClick={() => setActiveTool("translate")}
          className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 transition-colors ${
            activeTool === "translate"
              ? "bg-surface text-foreground shadow-sm"
              : "text-secondary hover:text-foreground"
          }`}
        >
          <Languages className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>{locale === "fr" ? "Traduction EN / FR / AR" : "EN / FR / AR Translation"}</span>
        </button>
      </div>

      {/* Tool 1: Cited Clause Extractor */}
      {activeTool === "extract" ? (
        <section className="glass-panel rounded-xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div className="flex items-center gap-2.5">
              <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
              <div>
                <h2 className="font-display text-base font-semibold text-foreground">
                  {locale === "fr" ? "Extracteur de Clauses Sourcées" : "Cited Clause Extractor"}
                </h2>
                <p className="text-xs text-muted">
                  {locale === "fr"
                    ? "Extraction structurée avec vérification mot pour mot contre la source officielle."
                    : "Structured extraction with deterministic verbatim quote verification against source text."}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {activeTenderTitle ? (
                <button
                  type="button"
                  onClick={() => setSourceText(activeTenderTitle)}
                  className="rounded-md border border-success/35 bg-success/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-success transition-colors hover:bg-success/20"
                >
                  Load Active Tender
                </button>
              ) : null}
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSourceText(p.text)}
                  className="btn-secondary px-2.5 py-1 font-mono text-[11px]"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 space-y-3">
            <textarea
              rows={4}
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              data-testid="ai-extract-input"
              className="w-full rounded-lg border border-border bg-surface-raised p-3 text-sm text-foreground focus:border-primary focus:outline-none"
            />
            <div className="flex items-center justify-end">
              <button
                type="button"
                data-testid="ai-extract-btn"
                disabled={extractLoading || !sourceText.trim()}
                onClick={() => void handleExtract()}
                className="btn-cta inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {extractLoading ? "Extracting…" : "Extract Cited Clauses"}
                </span>
              </button>
            </div>
          </div>

          {extractError ? (
            <div className="mt-3 rounded-lg border border-critical/35 bg-critical/10 p-3 text-xs text-critical">
              {extractError}
            </div>
          ) : null}

          {extractResult ? (
            <div className="mt-5 space-y-3" data-testid="ai-extract-results">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-raised/60 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-secondary">
                  <span className="font-semibold text-foreground">
                    Extracted {extractResult.clauses.length} Clauses
                  </span>
                  <span>·</span>
                  <span>Engine: {extractResult.provider.toUpperCase()}</span>
                  <span>·</span>
                  <span className="text-success">Verbatim Guardrail Active</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    copyWithFeedback(
                      "extract",
                      extractResult.clauses
                        .map(
                          (c) =>
                            `[${c.clause_ref} | p.${c.page_number} | ${c.category} | ${c.verification_status}]\n${c.requirement_text}\nQuote: "${c.verbatim_quote}"`
                        )
                        .join("\n\n")
                    )
                  }
                  className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                >
                  {copiedKey === "extract" ? (
                    <Check className="h-3 w-3 text-success" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedKey === "extract" ? "Copied Brief" : "Copy Structured Brief"}
                </button>
              </div>

              {extractResult.clauses.map((cl, idx) => {
                const pct = Math.round(cl.confidence * 100);
                return (
                  <div
                    key={`${cl.clause_ref}-${idx}`}
                    className="rounded-lg border border-border bg-surface-raised/50 p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        <span className="rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary uppercase">
                          {cl.category}
                        </span>
                        <span className="font-semibold text-foreground">
                          {cl.clause_ref}
                        </span>
                        <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-secondary">
                          p. {cl.page_number}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums text-muted">
                          <span>{pct}%</span>
                          <span className="h-1.5 w-14 overflow-hidden rounded-full bg-surface">
                            <span
                              className="block h-full rounded-full bg-primary"
                              style={{ width: `${pct}%` }}
                            />
                          </span>
                        </div>
                        <AiDisclosureBadge
                          verificationStatus={cl.verification_status}
                          compact
                        />
                      </div>
                    </div>
                    <p className="mt-2.5 text-sm font-medium leading-snug text-foreground">
                      {cl.requirement_text}
                    </p>
                    <blockquote className="mt-2 border-l-2 border-primary bg-surface py-2 pr-3 pl-3 font-mono text-[11px] leading-relaxed text-secondary">
                      “{cl.verbatim_quote}”
                    </blockquote>
                    {cl.guardrail_reason ? (
                      <p className="mt-2 font-mono text-[11px] text-caution">
                        Guardrail: {cl.guardrail_reason}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Tool 2: HS / CPV Matcher + Guardrail Demo */}
      {activeTool === "hs" ? (
        <section className="glass-panel rounded-xl p-5 sm:p-6">
          <div className="flex items-center gap-2.5 border-b border-border pb-4">
            <Tag className="h-4 w-4 text-primary" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base font-semibold text-foreground">
                {locale === "fr" ? "Classificateur SH / CPV & Test Garde-Fou" : "HS / CPV Customs Matcher & Guardrail Test"}
              </h2>
              <p className="text-xs text-muted">
                {locale === "fr"
                  ? "Démontre comment CYRKIL intercepte les citations hallucinées et impose NEEDS_REVIEW."
                  : "Demonstrates how CYRKIL catches hallucinated quotes and forces them to NEEDS_REVIEW."}
              </p>
            </div>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-secondary">Official Tender Text</span>
              <textarea
                rows={3}
                value={hsSourceText}
                onChange={(e) => setHsSourceText(e.target.value)}
                className="w-full rounded-lg border border-border bg-surface-raised p-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-secondary">Verbatim Quote to Classify</span>
              <textarea
                rows={3}
                value={hsQuote}
                onChange={(e) => setHsQuote(e.target.value)}
                className="w-full rounded-lg border border-border bg-surface-raised p-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={hsLoading}
              onClick={() => void handleHsMatch("titanium nuclear-grade impellers")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-caution/35 bg-caution/10 px-4 py-2 text-xs font-semibold text-caution transition-colors hover:bg-caution/20"
            >
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              Test Hallucination Guardrail
            </button>
            <button
              type="button"
              disabled={hsLoading}
              onClick={() => void handleHsMatch()}
              className="btn-cta inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold"
            >
              <Bot className="h-3.5 w-3.5" aria-hidden="true" />
              {hsLoading ? "Classifying…" : "Classify Grounded Quote"}
            </button>
          </div>

          {hsError ? (
            <div className="mt-3 rounded-lg border border-critical/35 bg-critical/10 p-3 text-xs text-critical">
              {hsError}
            </div>
          ) : null}

          {hsResult ? (
            <div className="mt-5 space-y-3 rounded-lg border border-border bg-surface-raised/50 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Customs &amp; Procurement Classification
                </span>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-[11px] tabular-nums text-muted">
                    Confidence: {Math.round(hsResult.confidence * 100)}%
                  </span>
                  {hsResult.verification_status === "VERIFIED" ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-success/30 bg-success/10 px-2.5 py-0.5 font-mono font-semibold text-success">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      VERIFIED
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-md border border-caution/30 bg-caution/10 px-2.5 py-0.5 font-mono font-semibold text-caution">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      NEEDS_REVIEW
                    </span>
                  )}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border bg-surface p-3">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-muted">
                    HS Tariff Code
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-primary">
                    {hsResult.proposed_hs_code ?? "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-surface p-3">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-muted">
                    EU CPV Code
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-foreground">
                    {hsResult.proposed_cpv_code ?? "—"}
                  </div>
                </div>
              </div>

              {lastTestedQuote?.isSyntheticTest ? (
                <div className="rounded-md border border-caution/30 bg-caution/10 px-3 py-2 font-mono text-[11px] text-caution">
                  {locale === "fr"
                    ? "Citation synthétique testée (votre saisie reste intacte) :"
                    : "Tested synthetic ungrounded quote (your input was preserved):"}{" "}
                  “{lastTestedQuote.quote}”
                </div>
              ) : null}

              <div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-muted">
                  Classification Rationale
                </div>
                <p className="mt-1 text-sm leading-relaxed text-secondary">
                  {hsResult.rationale}
                </p>
              </div>

              {hsResult.guardrail_reason ? (
                <div className="flex items-start gap-2 rounded-lg border border-caution/35 bg-caution/10 p-3 font-mono text-[11px] text-caution">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <strong>Guardrail Audit Alert:</strong>{" "}
                    {hsResult.guardrail_reason}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Tool 3: EN / FR / AR Translator */}
      {activeTool === "translate" ? (
        <section className="glass-panel rounded-xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div className="flex items-center gap-2.5">
              <Languages className="h-4 w-4 text-primary" aria-hidden="true" />
              <div>
                <h2 className="font-display text-base font-semibold text-foreground">
                  {locale === "fr" ? "Traducteur Technique (EN / FR / AR)" : "Technical Clause Translator (EN / FR / AR)"}
                </h2>
                <p className="text-xs text-muted">
                  Translates tender clauses while preserving exact clause numbers &amp; standards
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 font-mono text-xs">
              <select
                value={sourceLang}
                onChange={(e) => setSourceLang(e.target.value as "EN" | "FR" | "AR")}
                className="rounded-lg border border-border bg-surface-raised px-2.5 py-1 text-foreground"
              >
                <option value="EN">EN</option>
                <option value="FR">FR</option>
                <option value="AR">AR</option>
              </select>
              <span className="text-muted">→</span>
              <select
                value={targetLang}
                onChange={(e) => setTargetLang(e.target.value as "EN" | "FR" | "AR")}
                className="rounded-lg border border-border bg-surface-raised px-2.5 py-1 text-foreground"
              >
                <option value="AR">AR</option>
                <option value="FR">FR</option>
                <option value="EN">EN</option>
              </select>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            <textarea
              rows={3}
              value={trText}
              onChange={(e) => setTrText(e.target.value)}
              className="w-full rounded-lg border border-border bg-surface-raised p-3 text-sm text-foreground focus:border-primary focus:outline-none"
            />
            <div className="flex justify-end">
              <button
                type="button"
                disabled={trLoading || !trText.trim()}
                onClick={() => void handleTranslate()}
                className="btn-cta inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold"
              >
                <Languages className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{trLoading ? "Translating…" : "Translate & Preserve Clause Refs"}</span>
              </button>
            </div>
          </div>

          {trError ? (
            <div className="mt-3 rounded-lg border border-critical/35 bg-critical/10 p-3 text-xs text-critical">
              {trError}
            </div>
          ) : null}

          {trResult ? (
            <div className="mt-5 space-y-3 rounded-lg border border-border bg-surface-raised/50 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Side-by-Side Verified Translation ({trResult.source_lang} → {trResult.target_lang})
                </span>
                <button
                  type="button"
                  onClick={() => copyWithFeedback("translate", trResult.translated_text)}
                  className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                >
                  {copiedKey === "translate" ? (
                    <Check className="h-3 w-3 text-success" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedKey === "translate" ? "Copied" : "Copy Translation"}
                </button>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-border bg-surface p-3">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-muted">
                    Source ({trResult.source_lang})
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-secondary">
                    {trText}
                  </p>
                </div>
                <div className="rounded-lg border border-primary/25 bg-surface p-3">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-primary">
                    Translated ({trResult.target_lang})
                  </div>
                  <p
                    dir={trResult.target_lang === "AR" ? "rtl" : "ltr"}
                    className="mt-1.5 text-sm leading-relaxed text-foreground"
                  >
                    {trResult.translated_text}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                <span className="text-muted">Preserved Clause Refs &amp; Standards:</span>
                {trResult.preserved_clause_refs.map((ref) => (
                  <span
                    key={ref}
                    className="rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-primary"
                  >
                    {ref}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
