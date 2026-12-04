"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import { Button, Field, Panel, Select, StatusBadge, Textarea } from "@/components/ui";
import { aiMatchHsCode, aiTranslateText, getAiWorkerHealth } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { AiHsMatchResponse, AiTranslateResponse, AiWorkerHealthResponse } from "@/lib/types";

// Restored from the AI Lab view: the HS/CPV matcher and the translator. Each linked to a tender clause when one is
// chosen; pasted text is kept as unlinked and shown as such. Same BFF routes as before.
const UNLINKED_PASTE_DOC_ID = "00000000-0000-4000-8000-000000000000";
const PASTE_OPTION = "__paste__";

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

function normalizeVerificationStatus(status?: string): "VERIFIED" | "NEEDS_REVIEW" {
  return status?.toUpperCase() === "VERIFIED" ? "VERIFIED" : "NEEDS_REVIEW";
}

export function DocumentAiToolsPanel({ tenderId }: { tenderId: string }) {
  const { locale, t } = useI18n();
  const isFr = locale === "fr";
  const [health, setHealth] = useState<AiWorkerHealthResponse | null>(null);
  const [clauses, setClauses] = useState<TenderClauseItem[]>([]);
  const [clausesDocId, setClausesDocId] = useState<string | null>(null);
  const [selectedClauseId, setSelectedClauseId] = useState<string>("");
  const [sourceMode, setSourceMode] = useState<"tender" | "paste">("paste");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const selectedClause = clauses.find((c) => c.id === selectedClauseId) ?? null;
  const tenderDocUuid = selectedClause?.document_version_id ?? clausesDocId ?? null;
  const usingTenderClause = sourceMode === "tender" && Boolean(selectedClause);
  const isUnlinkedSource = !usingTenderClause || !tenderDocUuid;
  const effectiveDocId = usingTenderClause && tenderDocUuid ? tenderDocUuid : UNLINKED_PASTE_DOC_ID;
  const activeProvider = health?.ai_worker?.provider ?? "";
  const isOfflineFixture = activeProvider.toLowerCase() === "offline_fixture";

  // HS/CPV matcher
  const [hsSourceText, setHsSourceText] = useState(
    "Supply 45 Municipal Submersible Sewage Pumping Units, 75 kW separately testable motor assemblies conforming to IEC 60034-30-1 IE4."
  );
  const [hsQuote, setHsQuote] = useState("45 Municipal Submersible Sewage Pumping Units, 75 kW");
  const [hsResult, setHsResult] = useState<AiHsMatchResponse | null>(null);
  const [hsUnlinked, setHsUnlinked] = useState(true);
  const [hsLoading, setHsLoading] = useState(false);
  const [hsError, setHsError] = useState<string | null>(null);
  const [lastTestedQuote, setLastTestedQuote] = useState<{ quote: string; isSyntheticTest: boolean } | null>(null);

  // Translator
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

  function applyClauseToTools(clause: TenderClauseItem) {
    setHsSourceText(clause.requirement_text);
    setHsQuote(clause.requirement_text.slice(0, 120));
    setTrText(clause.requirement_text);
  }

  function handleSelectSource(value: string) {
    if (value === PASTE_OPTION) {
      setSourceMode("paste");
      return;
    }
    setSelectedClauseId(value);
    setSourceMode("tender");
    const next = clauses.find((c) => c.id === value);
    if (next) applyClauseToTools(next);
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
  }, []);

  useEffect(() => {
    let cancelled = false;
    setClauses([]);
    setClausesDocId(null);
    setSelectedClauseId("");
    setSourceMode("paste");

    void fetch(`/api/bff/tenders/${encodeURIComponent(tenderId)}/clauses`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
          applyClauseToTools(items[0]);
        }
      })
      .catch(() => {
        if (!cancelled) setClauses([]);
      });

    return () => {
      cancelled = true;
    };
  }, [tenderId]);

  async function handleHsMatch(quoteOverride?: string) {
    const activeQuote = quoteOverride ?? hsQuote;
    const pageNum = usingTenderClause && selectedClause ? selectedClause.page : 1;
    const clauseRef = usingTenderClause && selectedClause ? selectedClause.clause_ref : "Clause 1.1";
    const unlinked = isUnlinkedSource;
    setHsLoading(true);
    setHsError(null);
    setLastTestedQuote({ quote: activeQuote, isSyntheticTest: Boolean(quoteOverride) });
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
        err instanceof Error ? err.message : isFr ? "Échec de la classification SH" : "HS matching failed"
      );
    } finally {
      setHsLoading(false);
    }
  }

  async function handleTranslate() {
    const pageNum = usingTenderClause && selectedClause ? selectedClause.page : 1;
    const clauseRef = usingTenderClause && selectedClause ? selectedClause.clause_ref : "Clause 2.4";
    const unlinked = isUnlinkedSource;
    const quote = trText.trim();
    const clauseStatus =
      usingTenderClause && selectedClause ? normalizeVerificationStatus(selectedClause.verification_status) : "NEEDS_REVIEW";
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
        verification_status: unlinked || isOfflineFixture ? "NEEDS_REVIEW" : clauseStatus,
      });
      setTrResult(res);
    } catch (err) {
      setTrError(err instanceof Error ? err.message : isFr ? "Échec de la traduction" : "Translation failed");
    } finally {
      setTrLoading(false);
    }
  }

  return (
    <div className="space-y-6" data-testid="document-ai-tools">
      <Field label={isFr ? "Source du texte" : "Text source"} id="ai-tools-source">
        <Select
          id="ai-tools-source"
          aria-label={isFr ? "Source du texte" : "Text source"}
          value={sourceMode === "tender" && selectedClause ? selectedClause.id : PASTE_OPTION}
          onChange={(e) => handleSelectSource(e.target.value)}
        >
          {clauses.map((clause) => (
            <option key={clause.id} value={clause.id}>
              {clause.clause_ref} (p. {clause.page})
            </option>
          ))}
          <option value={PASTE_OPTION}>{isFr ? "Texte collé" : "Pasted text"}</option>
        </Select>
      </Field>

      <Panel
        title={isFr ? "Classificateur SH / CPV & test garde-fou" : "HS / CPV customs matcher & guardrail test"}
        description={
          isFr
            ? "Vérifie que la citation existe mot pour mot dans la source avant de valider."
            : "Verifies the quote exists verbatim in the source text before marking it verified."
        }
      >
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label={isFr ? "Texte officiel de l'appel d'offres" : "Official tender text"} id="ai-hs-source">
              <Textarea rows={3} value={hsSourceText} onChange={(e) => setHsSourceText(e.target.value)} />
            </Field>
            <Field label={isFr ? "Citation exacte à classer" : "Verbatim quote to classify"} id="ai-hs-quote">
              <Textarea rows={3} value={hsQuote} onChange={(e) => setHsQuote(e.target.value)} />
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
            <Button variant="primary" loading={hsLoading} onClick={() => void handleHsMatch()}>
              {isFr ? "Classer la citation" : "Classify grounded quote"}
            </Button>
          </div>

          {hsError ? (
            <p role="alert" className="text-sm text-critical">
              {t("common.error")}: {hsError}
            </p>
          ) : null}

          {hsResult ? (
            <div data-testid="ai-hs-results" className="space-y-4 border-t border-border pt-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <AiDisclosureBadge compact />
                  {hsUnlinked ? (
                    <span data-testid="ai-hs-unlinked-label" className="text-xs text-caution">
                      {isFr ? "Texte collé — non lié à un document" : "Pasted text — not linked to a tender document"}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs tabular-nums text-muted">
                    {isFr ? "Confiance" : "Confidence"}: {Math.round(hsResult.confidence * 100)}%
                  </span>
                  <StatusBadge code={hsResult.verification_status} data-testid="ai-hs-status" />
                </div>
              </div>

              <div className="space-y-2 rounded-md border border-border bg-surface-raised p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-accent-text">{hsResult.clause_ref}</span>
                  <span className="tabular-nums text-muted">p. {hsResult.page_number}</span>
                </div>
                <blockquote className="border-l-2 border-accent-text pl-3 text-secondary">
                  “{hsResult.verbatim_quote}”
                </blockquote>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-md border border-border p-3">
                  <p className="text-xs text-muted">{isFr ? "Code tarifaire SH" : "HS tariff code"}</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                    {hsResult.proposed_hs_code ?? "—"}
                  </p>
                </div>
                <div className="rounded-md border border-border p-3">
                  <p className="text-xs text-muted">{isFr ? "Code CPV UE" : "EU CPV code"}</p>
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
                <p className="text-xs font-medium text-muted">{isFr ? "Justification" : "Classification rationale"}</p>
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

      <Panel
        title={isFr ? "Traducteur technique (EN / FR / AR)" : "Technical clause translator (EN / FR / AR)"}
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
            <Textarea rows={3} value={trText} onChange={(e) => setTrText(e.target.value)} />
          </Field>
          <div className="flex justify-end">
            <Button variant="primary" loading={trLoading} disabled={!trText.trim()} onClick={() => void handleTranslate()}>
              {isFr ? "Traduire et conserver les références" : "Translate & preserve clause refs"}
            </Button>
          </div>

          {trError ? (
            <p role="alert" className="text-sm text-critical">
              {t("common.error")}: {trError}
            </p>
          ) : null}

          {trResult ? (
            <div data-testid="ai-translate-results" className="space-y-4 border-t border-border pt-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <AiDisclosureBadge compact />
                  {trUnlinked ? (
                    <span data-testid="ai-translate-unlinked-label" className="text-xs text-caution">
                      {isFr ? "Texte collé — non lié à un document" : "Pasted text — not linked to a tender document"}
                    </span>
                  ) : null}
                  {trCitation ? (
                    <StatusBadge code={trCitation.verification_status} data-testid="ai-translate-status" />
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
                    <span className="font-mono font-semibold text-accent-text">{trCitation.clause_ref}</span>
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
                  <p dir={trResult.target_lang === "AR" ? "rtl" : "ltr"} className="mt-1 text-foreground">
                    {trResult.translated_text}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted">
                  {isFr ? "Références et normes conservées :" : "Preserved clause refs & standards:"}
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
    </div>
  );
}
