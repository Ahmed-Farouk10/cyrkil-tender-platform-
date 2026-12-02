"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  FileDiff,
  FileUp,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { BffHttpError, getTenderDiff, ingestAddendum } from "@/lib/bffClient";
import { CANONICAL_ADDENDUM_V2_PAYLOAD } from "@/lib/demoConfig";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type { TenderDiffResponse } from "@/lib/types";

interface AddendumDiffPanelProps {
  tenderId: string;
  currentVersionNumber: number;
  refreshKey: number;
  userTimezone: string;
  onIngestSuccess: () => void;
}

function highlightIe4(text: string | null) {
  if (!text) return null;
  const marker = "IEC 60034-30-1 IE4";
  const idx = text.indexOf(marker);
  if (idx === -1) return text;
  const before = text.slice(0, idx);
  const after = text.slice(idx + marker.length);
  return (
    <>
      {before}
      <mark className="rounded bg-highlight/20 px-1 py-0.5 font-mono text-xs font-semibold text-highlight">
        {marker}
      </mark>
      {after}
    </>
  );
}

export function AddendumDiffPanel({
  tenderId,
  currentVersionNumber,
  refreshKey,
  userTimezone,
  onIngestSuccess,
}: AddendumDiffPanelProps) {
  const { locale, t } = useI18n();
  const [diff, setDiff] = useState<TenderDiffResponse | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDiff = useCallback(async () => {
    if (currentVersionNumber < 2) {
      setDiff(null);
      return;
    }
    setLoadingDiff(true);
    setError(null);
    try {
      const res = await getTenderDiff(tenderId, 1, 2, userTimezone);
      setDiff(res.diff);
    } catch (err: unknown) {
      if (err instanceof BffHttpError && err.status === 404) {
        setDiff(null);
      } else {
        setError(err instanceof Error ? err.message : "Failed to load addendum diff");
      }
    } finally {
      setLoadingDiff(false);
    }
  }, [tenderId, currentVersionNumber, userTimezone]);

  useEffect(() => {
    void loadDiff();
  }, [loadDiff, refreshKey]);

  const handleIngestV2 = async () => {
    setIngesting(true);
    setError(null);
    try {
      await ingestAddendum(tenderId, CANONICAL_ADDENDUM_V2_PAYLOAD);
      onIngestSuccess();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to ingest Addendum v2 (COR1)"
      );
    } finally {
      setIngesting(false);
    }
  };

  return (
    <section className="glass-panel rounded-xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <FileDiff className="h-4 w-4 text-primary" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-semibold text-foreground">
              {t("addenda.title")}
            </h2>
            <p className="text-xs text-muted">
              {locale === "fr"
                ? "Comparaison v1 vs v2 (Corrigendum COR1) avec propagation fournisseurs & gouvernance."
                : "Side-by-side v1 vs v2 (Corrigendum COR1) diff with supplier & approval propagation."}
            </p>
          </div>
        </div>

        {currentVersionNumber < 2 ? (
          <button
            type="button"
            data-testid="ingest-addendum-btn"
            disabled={ingesting}
            onClick={() => void handleIngestV2()}
            className="btn-cta inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold"
          >
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {ingesting
                ? t("common.loading")
                : locale === "fr"
                  ? "Ingérer l'Additif Officiel v2 (COR1)"
                  : "Ingest Official Addendum v2 (COR1)"}
            </span>
          </button>
        ) : (
          <span className="rounded-md border border-success/30 bg-success/10 px-2.5 py-1 font-mono text-xs font-semibold text-success">
            {locale === "fr" ? "Additif v2 (COR1) actif" : "Addendum v2 (COR1) Active"}
          </span>
        )}
      </div>

      {error ? (
        <div className="mt-4 rounded-lg border border-critical/35 bg-critical/10 p-3 text-xs text-critical">
          {error}
        </div>
      ) : null}

      {currentVersionNumber < 2 ? (
        <div className="mt-4 rounded-lg border border-dashed border-border bg-surface-raised/50 p-4">
          <div className="text-sm font-medium text-foreground">
            {locale === "fr"
              ? "Version actuelle : v1 (DCE initial). L'additif COR1 n'a pas encore été ingéré."
              : "Current tender version: v1 (Initial Notice). Official Corrigendum COR1 (v2) has not been ingested yet."}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-secondary">
            {locale === "fr"
              ? "Cliquez sur « Ingérer l'Additif Officiel v2 (COR1) » pour appliquer le passage IE3 → IEC 60034-30-1 IE4, prolonger la date limite (+14 jours), annuler l'alerte v1 et déclencher la ré-approbation."
              : "Click “Ingest Official Addendum v2 (COR1)” to apply the IE3 → IEC 60034-30-1 IE4 upgrade, extend the deadline (+14 days), cancel v1 reminders, and flag affected bid sections for re-approval."}
          </p>
        </div>
      ) : loadingDiff ? (
        <div className="mt-4 space-y-2.5">
          <div className="skeleton h-10 w-full" />
          <div className="skeleton h-24 w-full" />
        </div>
      ) : diff ? (
        <div className="mt-5 space-y-5">
          {/* eForms tags & deadline delta */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-raised/60 p-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 font-mono text-[11px] font-semibold text-muted uppercase">
                eForms:
              </span>
              {diff.eforms_tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-border bg-surface px-2 py-0.5 font-mono text-[11px] font-medium text-secondary"
                >
                  {tag}
                </span>
              ))}
            </div>

            {diff.deadline_delta.changed ? (
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
                <span className="text-muted line-through">
                  {diff.deadline_delta.from_closing_display ??
                    diff.deadline_delta.from_closing_at_utc}
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span className="font-semibold text-success">
                  {diff.deadline_delta.to_closing_display ??
                    diff.deadline_delta.to_closing_at_utc}
                </span>
                {typeof diff.deadline_delta.delta_days === "number" ? (
                  <span className="rounded-md border border-success/30 bg-success/10 px-2 py-0.5 text-[10px] font-bold text-success">
                    +{diff.deadline_delta.delta_days}d
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Side-by-side Clause Diffs */}
          <div>
            <h3 className="mb-2.5 font-display text-sm font-semibold text-foreground">
              {t("addenda.clauseDiffs")}
            </h3>
            <div className="space-y-3">
              {diff.clause_diffs.map((c) => (
                <div
                  key={c.clause_ref}
                  className="rounded-lg border border-border bg-surface-raised/50 p-4"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-mono text-xs">
                      <span className="font-bold text-foreground">{c.clause_ref}</span>
                      <span className="text-muted">· {c.category}</span>
                    </div>
                    <span className="rounded-md border border-caution/30 bg-caution/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-caution uppercase">
                      {c.change_kind}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded-lg border border-critical/25 bg-critical/5 p-3">
                      <div className="mb-1 font-mono text-[10px] font-semibold text-critical uppercase">
                        v1 (Previous)
                      </div>
                      <p className="text-xs leading-relaxed text-secondary">
                        {c.from_requirement_text ?? "—"}
                      </p>
                    </div>
                    <div className="rounded-lg border border-success/25 bg-success/5 p-3">
                      <div className="mb-1 font-mono text-[10px] font-semibold text-success uppercase">
                        v2 (COR1 Amended)
                      </div>
                      <p className="text-xs leading-relaxed text-foreground">
                        {highlightIe4(c.to_requirement_text)}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Supplier Compliance Deltas + Re-approval Sections */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-border bg-surface-raised/50 p-4">
              <h3 className="mb-3 flex items-center gap-2 font-display text-sm font-semibold text-foreground">
                <AlertTriangle className="h-4 w-4 text-caution" aria-hidden="true" />
                <span>{t("addenda.supplierDeltas")}</span>
              </h3>
              <div className="space-y-2.5">
                {diff.supplier_compliance_deltas.map((s) => {
                  const isNonCompliant =
                    s.to_status?.toUpperCase() === "NON_COMPLIANT";
                  return (
                    <div
                      key={s.supplier_id}
                      className="rounded-lg border border-border bg-surface p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {s.legal_name}
                        </span>
                        <div className="flex items-center gap-1.5 font-mono text-[11px]">
                          <span className="text-muted">
                            {s.from_status ?? "—"}
                          </span>
                          <ArrowRight className="h-3 w-3 text-muted" aria-hidden="true" />
                          <span
                            className={`rounded-md border px-2 py-0.5 font-semibold ${
                              isNonCompliant
                                ? "border-critical/30 bg-critical/10 text-critical"
                                : "border-success/30 bg-success/10 text-success"
                            }`}
                          >
                            {s.to_status ?? "—"}
                          </span>
                        </div>
                      </div>
                      {s.gap_reasons.length > 0 ? (
                        <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-critical">
                          {s.gap_reasons.map((reason) => (
                            <li key={reason}>{reason}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-lg border border-border bg-surface-raised/50 p-4">
              <h3 className="mb-3 flex items-center gap-2 font-display text-sm font-semibold text-foreground">
                <ShieldAlert className="h-4 w-4 text-caution" aria-hidden="true" />
                <span>{t("addenda.reapproval")}</span>
              </h3>
              <div className="space-y-2.5">
                {diff.needs_reapproval_sections.length === 0 ? (
                  <p className="text-xs text-muted">
                    {locale === "fr"
                      ? "Aucune section en attente de ré-approbation."
                      : "All sections are currently aligned with v2."}
                  </p>
                ) : (
                  diff.needs_reapproval_sections.map((sec) => (
                    <div
                      key={sec.section_id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-caution/30 bg-caution/5 p-3"
                    >
                      <div>
                        <div className="text-xs font-semibold text-foreground" title={sec.section_key}>
                          {codeLabel(sec.section_key, locale)}
                        </div>
                        <div className="mt-1 flex items-center gap-1 text-xs text-secondary">
                          <UserCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                          <span>
                            {sec.assigned_reviewer_name ?? "Unassigned Reviewer"}
                          </span>
                        </div>
                      </div>
                      <span
                        title={sec.status}
                        className="rounded-md border border-caution/30 bg-caution/10 px-2 py-0.5 text-[11px] font-semibold text-caution"
                      >
                        {codeLabel(sec.status, locale)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
