"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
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

export function AiDocumentLabView({
  activeTenderTitle,
}: {
  activeTenderTitle?: string;
}) {
  const { locale } = useI18n();
  const [health, setHealth] = useState<AiWorkerHealthResponse | null>(null);

  // Tool 1: Clause Extractor
  const [sourceText, setSourceText] = useState(PRESETS[0].text);
  const [extractResult, setExtractResult] =
    useState<AiExtractClausesResponse | null>(null);
  const [extractLoading, setExtractLoading] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  // Tool 2: HS/CPV Matcher + Guardrail Demo
  const [hsSourceText, setHsSourceText] = useState(
    "Supply 45 Municipal Submersible Sewage Pumping Units, 75 kW separately testable motor assemblies conforming to IEC 60034-30-1 IE4."
  );
  const [hsQuote, setHsQuote] = useState(
    "45 Municipal Submersible Sewage Pumping Units, 75 kW"
  );
  const [hsResult, setHsResult] = useState<AiHsMatchResponse | null>(null);
  const [hsLoading, setHsLoading] = useState(false);
  const [hsError, setHsError] = useState<string | null>(null);

  // Tool 3: Translator
  const [trText, setTrText] = useState(
    "Clause 2.4: Factories must hold valid ISO 9001:2015 and IEC 60034-30-1 IE4 certification through the 120-day bid validity period."
  );
  const [sourceLang, setSourceLang] = useState<"EN" | "FR" | "AR">("EN");
  const [targetLang, setTargetLang] = useState<"EN" | "FR" | "AR">("AR");
  const [trResult, setTrResult] = useState<AiTranslateResponse | null>(null);
  const [trLoading, setTrLoading] = useState(false);
  const [trError, setTrError] = useState<string | null>(null);

  useEffect(() => {
    void getAiWorkerHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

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
    if (quoteOverride) setHsQuote(quoteOverride);
    setHsLoading(true);
    setHsError(null);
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

  return (
    <div className="space-y-6" data-testid="ai-document-lab-view">
      {/* Header Banner */}
      <section className="glass-panel rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-highlight/40 bg-highlight/10 px-3 py-0.5 font-mono text-[11px] font-semibold text-highlight">
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                PROVIDER: {activeProvider.toUpperCase()}
              </span>
              <AiDisclosureBadge compact />
            </div>
            <h1 className="font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {locale === "fr"
                ? "Labo IA Documentaire — Extraction, Classification & Traduction"
                : "AI Document Lab — Cited Extraction, Customs Matching & Translation"}
            </h1>
            <p className="max-w-3xl text-xs leading-relaxed text-secondary">
              {locale === "fr"
                ? "L'IA s'exécute uniquement dans le worker isolé avec garde-fous déterministes (vérification mot pour mot des citations + seuil de confiance 0,80). Aucune décision de prix, conformité ou export n'est confiée au LLM."
                : "AI runs inside an isolated sidecar with deterministic citation & confidence guardrails (exact verbatim quote verification + 0.80 threshold). Zero LLM decisions touch compliance, pricing, or export gates."}
            </p>
          </div>
        </div>
      </section>

      {/* Tool 1: Cited Clause Extractor */}
      <section className="glass-panel rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-highlight" aria-hidden="true" />
            <div>
              <h2 className="font-display text-lg font-semibold text-foreground">
                1. {locale === "fr" ? "Extracteur de Clauses Sourcées" : "Cited Clause Extractor"}
              </h2>
              <p className="text-xs text-muted">
                POST /api/bff/ai/extract-clauses → ai-worker → Cloudflare Workers AI + Citation Guardrail
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {activeTenderTitle ? (
              <button
                type="button"
                onClick={() => setSourceText(activeTenderTitle)}
                className="rounded-full border border-success/45 bg-success/10 px-3 py-1 font-mono text-[11px] font-semibold text-success transition hover:bg-success/20"
              >
                Load Active Tender
              </button>
            ) : null}
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSourceText(p.text)}
                className="rounded-full border border-border bg-surface-raised px-3 py-1 font-mono text-[11px] text-secondary transition hover:border-highlight/50 hover:text-foreground"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 space-y-3">
          <textarea
            rows={3}
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            data-testid="ai-extract-input"
            className="w-full rounded-xl border border-border bg-surface-raised p-3 text-sm text-foreground focus:border-highlight/60 focus:outline-none"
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
          <div className="mt-3 rounded-xl border border-critical/40 bg-critical/10 p-3 text-xs text-critical">
            {extractError}
          </div>
        ) : null}

        {extractResult ? (
          <div className="mt-4 space-y-2.5" data-testid="ai-extract-results">
            <div className="font-mono text-[11px] text-muted">
              Provider: <strong className="text-highlight">{extractResult.provider}</strong> ·{" "}
              {extractResult.clauses.length} clauses extracted · {extractResult.ai_disclosure}
            </div>
            {extractResult.clauses.map((cl, idx) => (
              <div
                key={`${cl.clause_ref}-${idx}`}
                className="rounded-xl border border-border bg-surface-raised/70 p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-mono">
                    <span className="font-semibold text-foreground">{cl.clause_ref}</span>
                    <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-secondary">
                      p. {cl.page_number} · {cl.category}
                    </span>
                    <span className="text-[10px] text-muted">
                      conf: {(cl.confidence * 100).toFixed(0)}%
                    </span>
                  </div>
                  <AiDisclosureBadge verificationStatus={cl.verification_status} compact />
                </div>
                <p className="mt-2 text-sm text-foreground">{cl.requirement_text}</p>
                <p className="mt-1.5 rounded bg-surface/80 px-2.5 py-1.5 font-mono text-[11px] text-secondary">
                  “{cl.verbatim_quote}”
                </p>
                {cl.guardrail_reason ? (
                  <p className="mt-1.5 font-mono text-[11px] text-caution">
                    Guardrail: {cl.guardrail_reason}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </section>

      {/* Tool 2: HS / CPV Matcher + Guardrail Demo */}
      <section className="glass-panel rounded-2xl p-5 sm:p-6">
        <div className="flex items-center gap-2.5 border-b border-border pb-4">
          <Tag className="h-5 w-5 text-highlight" aria-hidden="true" />
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">
              2. {locale === "fr" ? "Classificateur SH / CPV & Test Garde-Fou" : "HS / CPV Customs Matcher & Guardrail Test"}
            </h2>
            <p className="text-xs text-muted">
              Proves how CYRKIL catches hallucinated quotes and forces them to NEEDS_REVIEW
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-secondary">Official Tender Text</span>
            <textarea
              rows={2}
              value={hsSourceText}
              onChange={(e) => setHsSourceText(e.target.value)}
              className="w-full rounded-xl border border-border bg-surface-raised p-2.5 text-xs text-foreground focus:border-highlight/60 focus:outline-none"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-secondary">Verbatim Quote to Classify</span>
            <textarea
              rows={2}
              value={hsQuote}
              onChange={(e) => setHsQuote(e.target.value)}
              className="w-full rounded-xl border border-border bg-surface-raised p-2.5 font-mono text-xs text-foreground focus:border-highlight/60 focus:outline-none"
            />
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={hsLoading}
            onClick={() => void handleHsMatch("titanium nuclear-grade impellers")}
            className="inline-flex items-center gap-1.5 rounded-full border border-caution/45 bg-caution/10 px-4 py-2 text-xs font-semibold text-caution transition hover:bg-caution/20"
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
          <div className="mt-3 rounded-xl border border-critical/40 bg-critical/10 p-3 text-xs text-critical">
            {hsError}
          </div>
        ) : null}

        {hsResult ? (
          <div className="mt-4 rounded-xl border border-border bg-surface-raised/70 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-mono">
                <span className="rounded-full border border-highlight/40 bg-highlight/10 px-2.5 py-0.5 font-semibold text-highlight">
                  HS {hsResult.proposed_hs_code}
                </span>
                <span className="rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 font-semibold text-foreground">
                  CPV {hsResult.proposed_cpv_code}
                </span>
              </div>
              {hsResult.verification_status === "VERIFIED" ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-success/40 bg-success/10 px-2.5 py-0.5 font-mono font-semibold text-success">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  VERIFIED
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-caution/40 bg-caution/10 px-2.5 py-0.5 font-mono font-semibold text-caution">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  NEEDS_REVIEW
                </span>
              )}
            </div>
            <p className="mt-2 text-sm text-secondary">{hsResult.rationale}</p>
            {hsResult.guardrail_reason ? (
              <p className="mt-1.5 font-mono text-[11px] text-caution">
                Guardrail blocked unverified claim: {hsResult.guardrail_reason}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Tool 3: EN / FR / AR Translator */}
      <section className="glass-panel rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-center gap-2.5">
            <Languages className="h-5 w-5 text-highlight" aria-hidden="true" />
            <div>
              <h2 className="font-display text-lg font-semibold text-foreground">
                3. {locale === "fr" ? "Traducteur Technique (EN / FR / AR)" : "Technical Clause Translator (EN / FR / AR)"}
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
            rows={2}
            value={trText}
            onChange={(e) => setTrText(e.target.value)}
            className="w-full rounded-xl border border-border bg-surface-raised p-3 text-sm text-foreground focus:border-highlight/60 focus:outline-none"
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
          <div className="mt-3 rounded-xl border border-critical/40 bg-critical/10 p-3 text-xs text-critical">
            {trError}
          </div>
        ) : null}

        {trResult ? (
          <div className="mt-4 rounded-xl border border-border bg-surface-raised/70 p-4 text-xs">
            <p
              dir={trResult.target_lang === "AR" ? "rtl" : "ltr"}
              className="text-sm leading-relaxed text-foreground"
            >
              {trResult.translated_text}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
              <span className="text-muted">Preserved refs:</span>
              {trResult.preserved_clause_refs.map((ref) => (
                <span
                  key={ref}
                  className="rounded-full border border-highlight/35 bg-highlight/10 px-2 py-0.5 text-highlight"
                >
                  {ref}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
