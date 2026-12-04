"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import { Button, Field, Panel, Select, StatusBadge, Textarea } from "@/components/ui";
import { aiExtractClauses } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { AiExtractClausesResponse } from "@/lib/types";

/** Document id used when the text is pasted and not linked to a tender document. */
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

/**
 * Cited clause extraction: a clause of the tender's own documents, or pasted text, is read by the AI worker and each
 * clause is checked verbatim against its source. Answers are labelled with their verification status.
 */
export function ClauseExtractionPanel({ tenderId }: { tenderId: string }) {
  const { locale } = useI18n();
  const isFr = locale === "fr";
  const [clauses, setClauses] = useState<TenderClauseItem[]>([]);
  const [clausesDocId, setClausesDocId] = useState<string | null>(null);
  const [clausesError, setClausesError] = useState(false);
  const [selectedClauseId, setSelectedClauseId] = useState("");
  const [sourceMode, setSourceMode] = useState<"tender" | "paste">("paste");
  const [sourceText, setSourceText] = useState(PRESETS[0].text);
  const [result, setResult] = useState<AiExtractClausesResponse | null>(null);
  const [resultLinked, setResultLinked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const selectedClause = clauses.find((c) => c.id === selectedClauseId) ?? clauses[0] ?? null;
  const linked = sourceMode === "tender" && selectedClause !== null;
  const documentId = linked
    ? (selectedClause.document_version_id ?? clausesDocId ?? UNLINKED_PASTE_DOC_ID)
    : UNLINKED_PASTE_DOC_ID;

  useEffect(() => {
    let cancelled = false;
    setClauses([]);
    setClausesDocId(null);
    setClausesError(false);
    setSelectedClauseId("");
    setSourceMode("paste");
    setResult(null);
    setError(null);

    fetch(`/api/bff/tenders/${encodeURIComponent(tenderId)}/clauses`, {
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
          setSourceText(items[0].requirement_text);
          setSourceMode("tender");
        }
      })
      .catch(() => {
        if (!cancelled) setClausesError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [tenderId]);

  function selectClause(id: string) {
    setSelectedClauseId(id);
    const next = clauses.find((c) => c.id === id);
    if (next) setSourceText(next.requirement_text);
  }

  function switchMode(next: "tender" | "paste") {
    setSourceMode(next);
    if (next === "tender" && selectedClause) setSourceText(selectedClause.requirement_text);
  }

  async function extract() {
    setLoading(true);
    setError(null);
    const page = linked ? selectedClause.page : 1;
    try {
      const res = await aiExtractClauses({ document_version_id: documentId, source_pages: { [page]: sourceText } });
      setResultLinked(linked && documentId !== UNLINKED_PASTE_DOC_ID);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : isFr ? "Échec de l'extraction" : "Extraction failed");
    } finally {
      setLoading(false);
    }
  }

  function copyBrief() {
    if (!result) return;
    const brief = result.clauses
      .map(
        (c) =>
          `[${c.clause_ref} | p.${c.page_number} | ${c.category} | ${c.verification_status}]\n${c.requirement_text}\nQuote: "${c.verbatim_quote}"`
      )
      .join("\n\n");
    void navigator.clipboard?.writeText(brief);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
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
        {clausesError ? (
          <p className="text-sm text-caution">
            {isFr ? "Impossible de charger les clauses de l'appel d'offres." : "Tender clauses could not be loaded."}
          </p>
        ) : null}

        {clauses.length > 0 ? (
          <div className="flex flex-wrap items-end gap-2">
            <Field label={isFr ? "Clause de l'appel d'offres" : "Tender clause"} id="clause-extract-select">
              <Select value={selectedClause?.id ?? ""} onChange={(e) => selectClause(e.target.value)}>
                {clauses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.clause_ref} · p.{c.page}
                  </option>
                ))}
              </Select>
            </Field>
            <Button
              size="sm"
              variant={sourceMode === "tender" ? "primary" : "secondary"}
              aria-pressed={sourceMode === "tender"}
              onClick={() => switchMode("tender")}
            >
              {isFr ? "Depuis l'appel d'offres" : "From the tender"}
            </Button>
            <Button
              size="sm"
              variant={sourceMode === "paste" ? "primary" : "secondary"}
              aria-pressed={sourceMode === "paste"}
              onClick={() => switchMode("paste")}
            >
              {isFr ? "Texte collé" : "Pasted text"}
            </Button>
          </div>
        ) : null}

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
            loading={loading}
            disabled={!sourceText.trim()}
            data-testid="ai-extract-btn"
            onClick={() => void extract()}
          >
            {isFr ? "Extraire les clauses sourcées" : "Extract cited clauses"}
          </Button>
        </div>

        {error ? (
          <p role="alert" className="text-sm text-critical">
            {error}
          </p>
        ) : null}

        {result ? (
          <div className="space-y-4 border-t border-border pt-4" data-testid="ai-extract-results">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold text-foreground">
                  {isFr
                    ? `${result.clauses.length} clause(s) extraite(s)`
                    : `Extracted ${result.clauses.length} clause(s)`}
                </span>
                <AiDisclosureBadge compact />
                {!resultLinked ? (
                  <span data-testid="ai-extract-unlinked-label" className="text-xs text-caution">
                    {isFr ? "Texte collé — non lié à un document" : "Pasted text — not linked to a tender document"}
                  </span>
                ) : null}
              </div>
              <Button size="sm" variant="secondary" onClick={copyBrief}>
                {copied ? <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                {copied
                  ? isFr
                    ? "Synthèse copiée"
                    : "Copied brief"
                  : isFr
                    ? "Copier la synthèse"
                    : "Copy structured brief"}
              </Button>
            </div>

            <ul className="divide-y divide-border rounded-md border border-border">
              {result.clauses.map((cl, idx) => (
                <li key={`${cl.clause_ref}-${idx}`} className="space-y-2 p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-foreground">{cl.clause_ref}</span>
                      <span className="tabular-nums text-muted">p. {cl.page_number}</span>
                      <span className="text-secondary">{cl.category}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs tabular-nums text-muted">{Math.round(cl.confidence * 100)}%</span>
                      <StatusBadge code={cl.verification_status} data-testid="ai-extract-status" />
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
  );
}
