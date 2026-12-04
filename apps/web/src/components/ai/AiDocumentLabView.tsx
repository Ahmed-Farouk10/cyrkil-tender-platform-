"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, Copy } from "lucide-react";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import {
  Button,
  EmptyState,
  Field,
  PageHeader,
  Panel,
  Select,
  Skeleton,
  StatusBadge,
  Tabs,
  Textarea,
} from "@/components/ui";
import {
  aiExtractClauses,
  aiMatchHsCode,
  aiTranslateText,
  getAiUsage,
  getAiWorkerHealth,
} from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type {
  AiExtractClausesResponse,
  AiHsMatchResponse,
  AiTranslateResponse,
  AiUsageResponse,
  AiWorkerHealthResponse,
  TenderSummaryItem,
} from "@/lib/types";

const UNLINKED_PASTE_DOC_ID = "00000000-0000-4000-8000-000000000000";

interface TenderClauseItem {
  id: string;
  clause_ref: string;
  page: number;
  category: string;
  requirement_text: string;
  verification_status: string;
  document_version_id?: string | null;
}

interface TenderClausesResponse {
  tender_id: string;
  total: number;
  items: TenderClauseItem[];
  document_version_id?: string | null;
}

const PRESETS = [
  {
    id: "pumps",
    en: "Sewage pumps (IE4)",
    fr: "Pompes eaux usées (IE4)",
    text: "Clause 1.1: Supply 45 Municipal Submersible Sewage Pumping Units, 75 kW separately testable motor assemblies. Clause 2.4: All 75 kW motors shall conform to IEC 60034-30-1 IE4 efficiency and carry valid ISO 9001:2015 and CE Machinery Directive 2006/42/EC certificates.",
  },
  {
    id: "electronics",
    en: "Grid electronics",
    fr: "Électronique réseau",
    text: "Section 3.2: Supply 120 smart grid SCADA telemetry RTU controllers with IEC 61850 compliance and IP66 enclosures. Delivery within 60 calendar days of PO to Lyon substation.",
  },
  {
    id: "medical",
    en: "Hospital imaging",
    fr: "Imagerie hospitalière",
    text: "Article 4.1: Supply 2 1.5T MRI superconducting diagnostic imaging systems including RF shielding cage and 5-year full-risk preventive maintenance.",
  },
];

function normalizeVerificationStatus(status?: string): "VERIFIED" | "NEEDS_REVIEW" {
  return status?.toUpperCase() === "VERIFIED" ? "VERIFIED" : "NEEDS_REVIEW";
}

export function AiDocumentLabView({
  activeTender,
}: {
  activeTender?: TenderSummaryItem;
  activeTenderTitle?: string;
}) {
  const { locale, t } = useI18n();
  const isFr = locale === "fr";
  const [health, setHealth] = useState<AiWorkerHealthResponse | null>(null);
  const [usage, setUsage] = useState<AiUsageResponse | null>(null);
  const [activeTool, setActiveTool] = useState<"extract" | "hs" | "translate">("extract");

  const [sourceMode, setSourceMode] = useState<"tender" | "paste">(
    activeTender ? "tender" : "paste"
  );
  const [clauses, setClauses] = useState<TenderClauseItem[]>([]);
  const [clausesDocId, setClausesDocId] = useState<string | null>(null);
  const [clausesLoading, setClausesLoading] = useState(false);
  const [clausesError, setClausesError] = useState<string | null>(null);
  const [selectedClauseId, setSelectedClauseId] = useState<string>("");

  const selectedClause =
    clauses.find((c) => c.id === selectedClauseId) ?? clauses[0] ?? null;
  const tenderDocUuid = selectedClause?.document_version_id ?? clausesDocId ?? null;
  const usingTenderClause =
    sourceMode === "tender" && Boolean(activeTender) && Boolean(selectedClause);
  const isUnlinkedSource = !usingTenderClause || !tenderDocUuid;
  const effectiveDocId =
    usingTenderClause && tenderDocUuid ? tenderDocUuid : UNLINKED_PASTE_DOC_ID;

  // Tool 1: Clause Extractor
  const [sourceText, setSourceText] = useState(PRESETS[0].text);
  const [extractResult, setExtractResult] = useState<AiExtractClausesResponse | null>(null);
  const [extractUnlinked, setExtractUnlinked] = useState(true);
  const [extractLoading, setExtractLoading] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  // Tool 2: HS/CPV Matcher + Guardrail Test
  const [hsSourceText, setHsSourceText] = useState(
    "Supply 45 Municipal Submersible Sewage Pumping Units, 75 kW separately testable motor assemblies conforming to IEC 60034-30-1 IE4."
  );
  const [hsQuote, setHsQuote] = useState(
    "45 Municipal Submersible Sewage Pumping Units, 75 kW"
  );
  const [hsResult, setHsResult] = useState<AiHsMatchResponse | null>(null);
  const [hsUnlinked, setHsUnlinked] = useState(true);
  const [hsLoading, setHsLoading] = useState(false);
  const [hsError, setHsError] = useState<string | null>(null);
  const [lastTestedQuote, setLastTestedQuote] = useState<{
    quote: string;
    isSyntheticTest: boolean;
  } | null>(null);

  // Tool 3: Translator
  const [trText, setTrText] = useState(
    "Clause 2.4: Factories must hold valid ISO 9001:2015 and IEC 60034-30-1 IE4 certification through the 120-day bid validity period."
  );
  const [sourceLang, setSourceLang] = useState<"EN" | "FR" | "AR">("EN");
  const [targetLang, setTargetLang] = useState<"EN" | "FR" | "AR">("AR");
  const [trResult, setTrResult] = useState<AiTranslateResponse | null>(null);
  const [trUnlinked, setTrUnlinked] = useState(true);
  const [trCitation, setTrCitation] = useState<{
    page: number;
    clause_ref: string;
    verbatim_quote: string;
    verification_status: "VERIFIED" | "NEEDS_REVIEW";
  } | null>(null);
  const [trLoading, setTrLoading] = useState(false);
  const [trError, setTrError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  function applyClauseToTools(clause: TenderClauseItem) {
    setSourceText(clause.requirement_text);
    setHsSourceText(clause.requirement_text);
    setHsQuote(clause.requirement_text.slice(0, 120));
    setTrText(clause.requirement_text);
  }

  function handleSelectClause(clauseId: string) {
    setSelectedClauseId(clauseId);
    const next = clauses.find((c) => c.id === clauseId);
    if (next) {
      applyClauseToTools(next);
    }
  }

  function handleSwitchMode(nextMode: "tender" | "paste") {
    setSourceMode(nextMode);
    if (nextMode === "tender" && selectedClause) {
      applyClauseToTools(selectedClause);
    }
  }

  function copyWithFeedback(key: string, text: string) {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  useEffect(() => {
    void getAiWorkerHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
    void getAiUsage()
      .then(setUsage)
      .catch(() => setUsage(null));
  }, []);

  useEffect(() => {
    setExtractResult(null);
    setHsResult(null);
    setTrResult(null);
    setLastTestedQuote(null);
    setExtractError(null);
    setHsError(null);
    setTrError(null);

    if (!activeTender?.id) {
      setClauses([]);
      setClausesDocId(null);
      setSelectedClauseId("");
      setClausesError(null);
      setClausesLoading(false);
      setSourceMode("paste");
      return;
    }

    let cancelled = false;
    setClausesLoading(true);
    setClausesError(null);

    void fetch(`/api/bff/tenders/${encodeURIComponent(activeTender.id)}/clauses`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        return (await res.json()) as TenderClausesResponse;
      })
      .then((data) => {
        if (cancelled) return;
        const items = Array.isArray(data.items) ? data.items : [];
        setClauses(items);
        setClausesDocId(data.document_version_id ?? null);
        if (items.length > 0) {
          setSelectedClauseId(items[0].id);
          setSourceMode("tender");
          setSourceText(items[0].requirement_text);
          setHsSourceText(items[0].requirement_text);
          setHsQuote(items[0].requirement_text.slice(0, 120));
          setTrText(items[0].requirement_text);
        } else {
          setSelectedClauseId("");
          setSourceMode("paste");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setClauses([]);
        setClausesDocId(null);
        setSelectedClauseId("");
        setSourceMode("paste");
        setClausesError(
          err instanceof Error
            ? err.message
            : isFr
              ? "Impossible de charger les clauses de l'appel d'offres"
              : "Failed to load tender clauses"
        );
      })
      .finally(() => {
        if (!cancelled) setClausesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTender?.id, isFr]);

  async function handleExtract() {
    setExtractLoading(true);
    setExtractError(null);
    const pageNum = usingTenderClause && selectedClause ? selectedClause.page : 1;
    const unlinked = isUnlinkedSource;
    try {
      const res = await aiExtractClauses({
        document_version_id: effectiveDocId,
        source_pages: { [pageNum]: sourceText },
      });
      setExtractUnlinked(unlinked);
      setExtractResult(res);
    } catch (err) {
      setExtractError(
        err instanceof Error
          ? err.message
          : isFr
            ? "Échec de l'extraction"
            : "Extraction failed"
      );
    } finally {
      setExtractLoading(false);
    }
  }

  async function handleHsMatch(quoteOverride?: string) {
    const activeQuote = quoteOverride ?? hsQuote;
    const pageNum = usingTenderClause && selectedClause ? selectedClause.page : 1;
    const clauseRef =
      usingTenderClause && selectedClause ? selectedClause.clause_ref : "Clause 1.1";
    const unlinked = isUnlinkedSource;
    setHsLoading(true);
    setHsError(null);
    setLastTestedQuote({
      quote: activeQuote,
      isSyntheticTest: Boolean(quoteOverride),
    });
    try {
      const res = await aiMatchHsCode({
        document_version_id: effectiveDocId,
        page_number: pageNum,
        clause_ref: clauseRef,
        verbatim_quote: activeQuote,
        source_text: hsSourceText,
      });
      setHsUnlinked(unlinked);
      setHsResult(res);
    } catch (err) {
      setHsError(
        err instanceof Error
          ? err.message
          : isFr
            ? "Échec de la classification SH"
            : "HS matching failed"
      );
    } finally {
      setHsLoading(false);
    }
  }

  async function handleTranslate() {
    const pageNum = usingTenderClause && selectedClause ? selectedClause.page : 1;
    const clauseRef =
      usingTenderClause && selectedClause ? selectedClause.clause_ref : "Clause 2.4";
    const unlinked = isUnlinkedSource;
    const quote = trText.trim();
    const clauseStatus =
      usingTenderClause && selectedClause
        ? normalizeVerificationStatus(selectedClause.verification_status)
        : "NEEDS_REVIEW";
    setTrLoading(true);
    setTrError(null);
    try {
      const res = await aiTranslateText({
        text: trText,
        source_lang: sourceLang,
        target_lang: targetLang,
        clause_refs: [clauseRef],
      });
      setTrUnlinked(unlinked);
      setTrCitation({
        page: pageNum,
        clause_ref: clauseRef,
        verbatim_quote: quote,
        verification_status:
          unlinked || isOfflineFixture ? "NEEDS_REVIEW" : clauseStatus,
      });
      setTrResult(res);
    } catch (err) {
      setTrError(
        err instanceof Error
          ? err.message
          : isFr
            ? "Échec de la traduction"
            : "Translation failed"
      );
    } finally {
      setTrLoading(false);
    }
  }

  const activeProvider = health?.ai_worker?.provider ?? (isFr ? "vérification…" : "checking…");
  const isOfflineFixture =
    activeProvider.toLowerCase() === "offline_fixture" ||
    extractResult?.provider?.toLowerCase() === "offline_fixture";

  return (
    <div className="space-y-6" data-testid="ai-document-lab-view">
      <PageHeader
        title={isFr ? "Labo IA Documentaire" : "AI Document Lab"}
        description={
          isFr
            ? "Extrayez des clauses, proposez des codes SH/CPV et traduisez les textes d'appel d'offres pour vérification humaine."
            : "Extract clauses, suggest HS and CPV codes, and translate tender text for human review."
        }
        meta={
          <>
            {activeTender ? (
              <span data-testid="ai-lab-active-tender" className="font-mono font-semibold text-accent-text">
                {activeTender.external_ref}
              </span>
            ) : null}
            <span>
              {isFr ? "Fournisseur :" : "Provider:"} {activeProvider}
            </span>
            {usage ? (
              <span data-testid="ai-lab-usage">
                {isFr
                  ? `Quota IA aujourd'hui : ${usage.neurons_used} / ${usage.ceiling} neurones (${usage.percent_used.toFixed(0)} %)`
                  : `AI quota today: ${usage.neurons_used} / ${usage.ceiling} neurons (${usage.percent_used.toFixed(0)}%)`}
              </span>
            ) : null}
          </>
        }
      />

      {isOfflineFixture ? (
        <div
          role="status"
          data-testid="ai-offline-fixture-banner"
          className="flex items-start gap-3 rounded-lg border border-caution/30 bg-caution/10 px-4 py-3 text-sm text-caution"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <strong className="font-semibold">
              {isFr
                ? "Sortie de démonstration : réponses prédéfinies, pas une vraie IA."
                : "Demo output: canned, not real AI."}
            </strong>{" "}
            <span>
              {isFr
                ? "Le service utilise des exemples statiques hors ligne plutôt qu'un modèle en direct."
                : "The worker is running with offline fixtures rather than live model inference."}
            </span>
          </div>
        </div>
      ) : null}

      <Panel
        data-testid="ai-source-selector"
        title={isFr ? "Source documentaire" : "Source input"}
        description={
          activeTender
            ? isFr
              ? `Sélectionnez une clause de ${activeTender.external_ref} ou passez au texte collé.`
              : `Select a clause from ${activeTender.external_ref} or switch to pasted text.`
            : isFr
              ? "Aucun appel d'offres actif — mode texte collé."
              : "No active tender selected — paste-text mode."
        }
        actions={
          <>
            {activeTender ? (
              <Button
                size="sm"
                variant={sourceMode === "tender" ? "primary" : "secondary"}
                data-testid="ai-source-mode-tender"
                onClick={() => handleSwitchMode("tender")}
              >
                {isFr
                  ? `Clauses (${clauses.length})`
                  : `Tender clauses (${clauses.length})`}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant={sourceMode === "paste" || !activeTender ? "primary" : "secondary"}
              data-testid="ai-source-mode-paste"
              onClick={() => handleSwitchMode("paste")}
            >
              {isFr ? "Coller un texte" : "Paste text"}
            </Button>
          </>
        }
      >
        {activeTender && sourceMode === "tender" ? (
          <div className="space-y-3">
            {clausesLoading ? (
              <Skeleton lines={2} />
            ) : clausesError ? (
              <EmptyState
                tone="error"
                title={isFr ? "Impossible de charger les clauses" : "Could not load clauses"}
                description={clausesError}
                action={
                  <Button onClick={() => handleSwitchMode("paste")}>
                    {isFr ? "Passer au texte collé" : "Switch to paste text"}
                  </Button>
                }
              />
            ) : clauses.length === 0 ? (
              <EmptyState
                title={
                  isFr
                    ? "Aucune clause disponible pour cet appel d'offres"
                    : "No clauses available for this tender yet"
                }
                action={
                  <Button onClick={() => handleSwitchMode("paste")}>
                    {isFr ? "Coller un texte" : "Paste text"}
                  </Button>
                }
              />
            ) : (
              <>
                <Field label={isFr ? "Clause active" : "Active clause"} id="ai-clause-select">
                  <Select
                    data-testid="ai-clause-select"
                    value={selectedClause?.id ?? ""}
                    onChange={(e) => handleSelectClause(e.target.value)}
                  >
                    {clauses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {`${c.clause_ref} · p. ${c.page} — ${
                          c.requirement_text.length > 90
                            ? `${c.requirement_text.slice(0, 87)}…`
                            : c.requirement_text
                        }`}
                      </option>
                    ))}
                  </Select>
                </Field>

                {selectedClause ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-accent-text">
                      {selectedClause.clause_ref}
                    </span>
                    <span className="tabular-nums text-muted">p. {selectedClause.page}</span>
                    <StatusBadge
                      code={normalizeVerificationStatus(selectedClause.verification_status)}
                      data-testid="ai-selected-clause-status"
                    />
                  </div>
                ) : null}

                {!tenderDocUuid ? (
                  <p data-testid="ai-missing-doc-uuid-note" className="text-xs text-muted">
                    {isFr
                      ? "Aucun identifiant de document lié n'est exposé pour cette clause ; la requête reste non liée."
                      : "No linked document ID is exposed for this clause; requests run as unlinked text."}
                  </p>
                ) : null}
              </>
            )}
          </div>
        ) : (
          <div data-testid="ai-unlinked-paste-badge">
            <StatusBadge
              code="NEEDS_REVIEW"
              label={
                isFr
                  ? "Texte collé — non lié à un document d'appel d'offres"
                  : "Pasted text — not linked to a tender document"
              }
            />
          </div>
        )}
      </Panel>

      <Tabs
        label={isFr ? "Outils documentaires" : "AI document tools"}
        value={activeTool}
        onChange={setActiveTool}
        items={[
          { id: "extract", label: isFr ? "Extraction de clauses" : "Clause extraction" },
          { id: "hs", label: isFr ? "SH / CPV & garde-fou" : "HS / CPV & guardrail" },
          { id: "translate", label: isFr ? "Traduction EN / FR / AR" : "EN / FR / AR translation" },
        ]}
      >
        {activeTool === "extract" ? (
          <Panel
            title={isFr ? "Extracteur de clauses sourcées" : "Cited clause extractor"}
            description={
              isFr
                ? "Extraction structurée avec vérification mot pour mot contre la source officielle."
                : "Structured extraction with verbatim quote verification against source text."
            }
            actions={
              <div className="flex flex-wrap gap-2">
                {PRESETS.map((p) => (
                  <Button
                    key={p.id}
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setSourceMode("paste");
                      setSourceText(p.text);
                    }}
                  >
                    {isFr ? p.fr : p.en}
                  </Button>
                ))}
              </div>
            }
          >
            <div className="space-y-4">
              <Field label={isFr ? "Texte source" : "Source text"} id="ai-extract-input">
                <Textarea
                  rows={4}
                  value={sourceText}
                  onChange={(e) => setSourceText(e.target.value)}
                  data-testid="ai-extract-input"
                />
              </Field>
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  loading={extractLoading}
                  disabled={!sourceText.trim()}
                  data-testid="ai-extract-btn"
                  onClick={() => void handleExtract()}
                >
                  {isFr ? "Extraire les clauses sourcées" : "Extract cited clauses"}
                </Button>
              </div>

              {extractError ? (
                <p role="alert" className="text-sm text-critical">
                  {t("common.error")}: {extractError}
                </p>
              ) : null}

              {extractResult ? (
                <div className="space-y-4 border-t border-border pt-4" data-testid="ai-extract-results">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-semibold text-foreground">
                        {isFr
                          ? `${extractResult.clauses.length} clause(s) extraite(s)`
                          : `Extracted ${extractResult.clauses.length} clause(s)`}
                      </span>
                      <AiDisclosureBadge compact />
                      {extractUnlinked ? (
                        <span data-testid="ai-extract-unlinked-label" className="text-xs text-caution">
                          {isFr
                            ? "Texte collé — non lié à un document"
                            : "Pasted text — not linked to a tender document"}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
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
                    >
                      {copiedKey === "extract" ? (
                        <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {copiedKey === "extract"
                        ? isFr
                          ? "Synthèse copiée"
                          : "Copied brief"
                        : isFr
                          ? "Copier la synthèse"
                          : "Copy structured brief"}
                    </Button>
                  </div>

                  <ul className="divide-y divide-border rounded-md border border-border">
                    {extractResult.clauses.map((cl, idx) => (
                      <li key={`${cl.clause_ref}-${idx}`} className="space-y-2 p-4 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-semibold text-foreground">
                              {cl.clause_ref}
                            </span>
                            <span className="tabular-nums text-muted">p. {cl.page_number}</span>
                            <span className="text-secondary">{cl.category}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs tabular-nums text-muted">
                              {Math.round(cl.confidence * 100)}%
                            </span>
                            <StatusBadge
                              code={cl.verification_status}
                              data-testid="ai-extract-status"
                            />
                          </div>
                        </div>
                        <p className="font-medium text-foreground">{cl.requirement_text}</p>
                        <blockquote className="border-l-2 border-accent-text pl-3 text-xs text-secondary">
                          “{cl.verbatim_quote}”
                        </blockquote>
                        {cl.guardrail_reason ? (
                          <p className="text-xs text-caution">
                            {isFr ? "Contrôle : " : "Guardrail: "}
                            {cl.guardrail_reason}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </Panel>
        ) : null}

        {activeTool === "hs" ? (
          <Panel
            title={
              isFr
                ? "Classificateur SH / CPV & test garde-fou"
                : "HS / CPV customs matcher & guardrail test"
            }
            description={
              isFr
                ? "Vérifie que la citation existe mot pour mot dans la source avant de valider."
                : "Verifies the quote exists verbatim in the source text before marking it verified."
            }
          >
            <div className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Field
                  label={isFr ? "Texte officiel de l'appel d'offres" : "Official tender text"}
                  id="ai-hs-source"
                >
                  <Textarea
                    rows={3}
                    value={hsSourceText}
                    onChange={(e) => setHsSourceText(e.target.value)}
                  />
                </Field>
                <Field
                  label={isFr ? "Citation exacte à classer" : "Verbatim quote to classify"}
                  id="ai-hs-quote"
                >
                  <Textarea
                    rows={3}
                    value={hsQuote}
                    onChange={(e) => setHsQuote(e.target.value)}
                  />
                </Field>
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  variant="secondary"
                  disabled={hsLoading}
                  onClick={() => void handleHsMatch("titanium nuclear-grade impellers")}
                >
                  {isFr ? "Tester une citation inventée" : "Test hallucination guardrail"}
                </Button>
                <Button
                  variant="primary"
                  loading={hsLoading}
                  onClick={() => void handleHsMatch()}
                >
                  {isFr ? "Classer la citation" : "Classify grounded quote"}
                </Button>
              </div>

              {hsError ? (
                <p role="alert" className="text-sm text-critical">
                  {t("common.error")}: {hsError}
                </p>
              ) : null}

              {hsResult ? (
                <div
                  data-testid="ai-hs-results"
                  className="space-y-4 border-t border-border pt-4 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <AiDisclosureBadge compact />
                      {hsUnlinked ? (
                        <span data-testid="ai-hs-unlinked-label" className="text-xs text-caution">
                          {isFr
                            ? "Texte collé — non lié à un document"
                            : "Pasted text — not linked to a tender document"}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs tabular-nums text-muted">
                        {isFr ? "Confiance" : "Confidence"}:{" "}
                        {Math.round(hsResult.confidence * 100)}%
                      </span>
                      <StatusBadge
                        code={hsResult.verification_status}
                        data-testid="ai-hs-status"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 rounded-md border border-border bg-surface-raised p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-accent-text">
                        {hsResult.clause_ref}
                      </span>
                      <span className="tabular-nums text-muted">p. {hsResult.page_number}</span>
                    </div>
                    <blockquote className="border-l-2 border-accent-text pl-3 text-secondary">
                      “{hsResult.verbatim_quote}”
                    </blockquote>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="rounded-md border border-border p-3">
                      <p className="text-xs text-muted">
                        {isFr ? "Code tarifaire SH" : "HS tariff code"}
                      </p>
                      <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                        {hsResult.proposed_hs_code ?? "—"}
                      </p>
                    </div>
                    <div className="rounded-md border border-border p-3">
                      <p className="text-xs text-muted">
                        {isFr ? "Code CPV UE" : "EU CPV code"}
                      </p>
                      <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                        {hsResult.proposed_cpv_code ?? "—"}
                      </p>
                    </div>
                  </div>

                  {lastTestedQuote?.isSyntheticTest ? (
                    <p className="text-xs text-caution">
                      {isFr
                        ? "Citation synthétique testée (votre saisie reste intacte) : "
                        : "Tested synthetic ungrounded quote (your input was preserved): "}
                      “{lastTestedQuote.quote}”
                    </p>
                  ) : null}

                  <div>
                    <p className="text-xs font-medium text-muted">
                      {isFr ? "Justification" : "Classification rationale"}
                    </p>
                    <p className="mt-1 text-secondary">{hsResult.rationale}</p>
                  </div>

                  {hsResult.guardrail_reason ? (
                    <p className="rounded-md border border-caution/30 bg-caution/10 p-3 text-xs text-caution">
                      <strong>{isFr ? "Alerte garde-fou : " : "Guardrail alert: "}</strong>
                      {hsResult.guardrail_reason}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Panel>
        ) : null}

        {activeTool === "translate" ? (
          <Panel
            title={
              isFr
                ? "Traducteur technique (EN / FR / AR)"
                : "Technical clause translator (EN / FR / AR)"
            }
            description={
              isFr
                ? "Traduit les clauses tout en conservant les références et normes exactes."
                : "Translates tender clauses while preserving exact clause numbers and standards."
            }
            actions={
              <div className="flex items-center gap-2">
                <Select
                  aria-label={isFr ? "Langue source" : "Source language"}
                  value={sourceLang}
                  onChange={(e) => setSourceLang(e.target.value as "EN" | "FR" | "AR")}
                >
                  <option value="EN">EN</option>
                  <option value="FR">FR</option>
                  <option value="AR">AR</option>
                </Select>
                <span className="text-muted">→</span>
                <Select
                  aria-label={isFr ? "Langue cible" : "Target language"}
                  value={targetLang}
                  onChange={(e) => setTargetLang(e.target.value as "EN" | "FR" | "AR")}
                >
                  <option value="AR">AR</option>
                  <option value="FR">FR</option>
                  <option value="EN">EN</option>
                </Select>
              </div>
            }
          >
            <div className="space-y-4">
              <Field label={isFr ? "Texte à traduire" : "Text to translate"} id="ai-translate-input">
                <Textarea
                  rows={3}
                  value={trText}
                  onChange={(e) => setTrText(e.target.value)}
                />
              </Field>
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  loading={trLoading}
                  disabled={!trText.trim()}
                  onClick={() => void handleTranslate()}
                >
                  {isFr
                    ? "Traduire et conserver les références"
                    : "Translate & preserve clause refs"}
                </Button>
              </div>

              {trError ? (
                <p role="alert" className="text-sm text-critical">
                  {t("common.error")}: {trError}
                </p>
              ) : null}

              {trResult ? (
                <div
                  data-testid="ai-translate-results"
                  className="space-y-4 border-t border-border pt-4 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <AiDisclosureBadge compact />
                      {trUnlinked ? (
                        <span data-testid="ai-translate-unlinked-label" className="text-xs text-caution">
                          {isFr
                            ? "Texte collé — non lié à un document"
                            : "Pasted text — not linked to a tender document"}
                        </span>
                      ) : null}
                      {trCitation ? (
                        <StatusBadge
                          code={trCitation.verification_status}
                          data-testid="ai-translate-status"
                        />
                      ) : null}
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => copyWithFeedback("translate", trResult.translated_text)}
                    >
                      {copiedKey === "translate" ? (
                        <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {copiedKey === "translate"
                        ? isFr
                          ? "Copié"
                          : "Copied"
                        : isFr
                          ? "Copier la traduction"
                          : "Copy translation"}
                    </Button>
                  </div>

                  {trCitation ? (
                    <div className="space-y-2 rounded-md border border-border bg-surface-raised p-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-accent-text">
                          {trCitation.clause_ref}
                        </span>
                        <span className="tabular-nums text-muted">p. {trCitation.page}</span>
                      </div>
                      <blockquote className="border-l-2 border-accent-text pl-3 text-secondary">
                        “{trCitation.verbatim_quote}”
                      </blockquote>
                    </div>
                  ) : null}

                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="rounded-md border border-border p-3">
                      <p className="text-xs font-medium text-muted">
                        {isFr ? "Source" : "Source"} ({trResult.source_lang})
                      </p>
                      <p className="mt-1 text-secondary">{trText}</p>
                    </div>
                    <div className="rounded-md border border-border p-3">
                      <p className="text-xs font-medium text-accent-text">
                        {isFr ? "Traduction" : "Translated"} ({trResult.target_lang})
                      </p>
                      <p
                        dir={trResult.target_lang === "AR" ? "rtl" : "ltr"}
                        className="mt-1 text-foreground"
                      >
                        {trResult.translated_text}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-muted">
                      {isFr
                        ? "Références et normes conservées :"
                        : "Preserved clause refs & standards:"}
                    </span>
                    {trResult.preserved_clause_refs.map((ref) => (
                      <span key={ref} className="font-mono font-medium text-accent-text">
                        {ref}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </Panel>
        ) : null}
      </Tabs>
    </div>
  );
}
