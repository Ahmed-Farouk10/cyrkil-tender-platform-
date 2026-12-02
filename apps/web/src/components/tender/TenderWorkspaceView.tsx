"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  FileWarning,
  ShieldCheck,
} from "lucide-react";
import type { WorkspaceTab } from "@/components/shell/AppShell";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import { AddendumDiffPanel } from "@/components/tender/AddendumDiffPanel";
import { ClauseSearchPanel } from "@/components/tender/ClauseSearchPanel";
import { ConnectorRegistryPanel } from "@/components/tender/ConnectorRegistryPanel";
import { PipelineStepper } from "@/components/tender/PipelineStepper";
import { getBidReadiness } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { BidReadinessResponse } from "@/lib/types";

interface TenderWorkspaceViewProps {
  tenderId: string;
  refreshKey: number;
  onDataChanged: () => void;
  onNavigateTab?: (tab: WorkspaceTab) => void;
  onTenderImported?: (
    tenderId: string,
    meta?: { externalRef: string; title: string }
  ) => void;
}

function formatReadableDate(
  iso: string | null | undefined,
  timeZone?: string,
  dateOnly = false
): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      ...(dateOnly ? {} : { hour: "2-digit", minute: "2-digit" }),
      ...(timeZone ? { timeZone } : {}),
    }).format(parsed);
  } catch {
    try {
      return new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(parsed);
    } catch {
      return iso;
    }
  }
}

export function TenderWorkspaceView({
  tenderId,
  refreshKey,
  onDataChanged,
  onNavigateTab,
  onTenderImported,
}: TenderWorkspaceViewProps) {
  const { locale, t } = useI18n();
  const [readiness, setReadiness] = useState<BidReadinessResponse | null>(null);
  const [selectedCountry, setSelectedCountry] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const userTimezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  const fetchReadiness = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getBidReadiness(tenderId, userTimezone);
      setReadiness(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load bid readiness");
    } finally {
      setLoading(false);
    }
  }, [tenderId, userTimezone]);

  useEffect(() => {
    void fetchReadiness();
  }, [fetchReadiness, refreshKey]);

  if (loading && !readiness) {
    return (
      <div className="glass-panel rounded-xl p-6 space-y-4">
        <div className="skeleton h-5 w-40" />
        <div className="skeleton h-8 w-3/4" />
        <div className="grid grid-cols-1 gap-3 pt-2 md:grid-cols-3">
          <div className="skeleton h-14 w-full" />
          <div className="skeleton h-14 w-full" />
          <div className="skeleton h-14 w-full" />
        </div>
      </div>
    );
  }

  if (error && !readiness) {
    return (
      <div className="rounded-2xl border border-critical/40 bg-critical/10 p-6 text-sm text-critical">
        {error}
      </div>
    );
  }

  if (!readiness) return null;

  const { deadline_summary: dl, sanctions_gate_summary: sanctions } = readiness;
  const hasUnpublishedTimeWarning =
    !dl.closing_time_published ||
    dl.warnings.some((w) => w.toUpperCase().includes("UNPUBLISHED_TIME"));

  const recBadgeClass =
    readiness.recommendation === "GO"
      ? "border-success/40 bg-success/10 text-success"
      : readiness.recommendation === "CONDITIONAL_GO"
        ? "border-caution/40 bg-caution/10 text-caution"
        : "border-critical/40 bg-critical/10 text-critical";

  return (
    <div className="space-y-5">
      {/* Executive Tender Header & Metrics Strip */}
      <section className="glass-panel rounded-xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold text-primary">
                {readiness.external_ref}
              </span>
              {readiness.is_simulated_seed ? (
                <span className="rounded-md border border-premium/35 bg-premium/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-premium uppercase">
                  {readiness.seed_badge ?? t("banner.simulatedSeed")}
                </span>
              ) : (
                <span className="rounded-md border border-success/35 bg-success/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-success uppercase">
                  LIVE OFFICIAL TENDER
                </span>
              )}
              <AiDisclosureBadge compact />
            </div>
            <h1 className="font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {readiness.title}
            </h1>
          </div>

          <div className="flex flex-col items-start gap-1 sm:items-end shrink-0">
            <span className="font-mono text-[10px] font-medium tracking-wider text-muted uppercase">
              {t("readiness.recommendation")}
            </span>
            <span
              data-testid="readiness-recommendation"
              className={`rounded-md border px-3 py-1 font-mono text-xs font-bold tracking-wider uppercase ${recBadgeClass}`}
            >
              {readiness.recommendation}
            </span>
          </div>
        </div>

        {/* Hairline-Divided 3-Column Metrics Strip */}
        <div className="mt-5 grid grid-cols-1 divide-y divide-border rounded-lg border border-border bg-surface-raised/60 md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="flex items-start gap-2.5 p-3.5">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-mono text-[10px] font-medium tracking-wider text-muted uppercase">
                {t("readiness.buyerTz")} (
                {dl.buyer_timezone ?? (locale === "fr" ? "NON PUBLIÉ" : "UNPUBLISHED")})
              </div>
              <div className="mt-1 font-mono text-xs font-semibold tabular-nums text-foreground">
                {/* No published zone: UTC rendering keeps the notice's own digits. */}
                {formatReadableDate(
                  dl.closing_at_buyer_tz ?? dl.closing_at_utc,
                  dl.buyer_timezone ?? "UTC",
                  !dl.closing_time_published
                )}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 p-3.5">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-secondary" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-mono text-[10px] font-medium tracking-wider text-muted uppercase">
                {t("readiness.userTz")} ({dl.user_timezone})
              </div>
              <div className="mt-1 font-mono text-xs font-semibold tabular-nums text-foreground">
                {/* Converting needs both a published time and a published zone. */}
                {dl.closing_time_published && dl.timezone_published
                  ? formatReadableDate(
                      dl.closing_at_user_tz ?? dl.closing_at_utc,
                      dl.user_timezone
                    )
                  : "—"}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 p-3.5">
            <ShieldCheck
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                sanctions.clear_count === 0 &&
                sanctions.needs_review_count === 0 &&
                sanctions.flagged_count === 0 &&
                sanctions.blocked_count === 0
                  ? "text-muted"
                  : sanctions.status === "CLEAR"
                    ? "text-success"
                    : "text-caution"
              }`}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="font-mono text-[10px] font-medium tracking-wider text-muted uppercase">
                {t("readiness.sanctionsGate")}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold tabular-nums text-foreground">
                {sanctions.clear_count === 0 &&
                sanctions.needs_review_count === 0 &&
                sanctions.flagged_count === 0 &&
                sanctions.blocked_count === 0
                  ? "PENDING (0 suppliers qualified yet)"
                  : `${sanctions.status} (${sanctions.clear_count} clear / ${sanctions.needs_review_count} review)`}
              </div>
            </div>
          </div>
        </div>

        {hasUnpublishedTimeWarning ? (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2.5 rounded-lg border border-caution/35 bg-caution/10 p-3 text-xs text-caution"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <span className="font-mono font-semibold">UNPUBLISHED_TIME: </span>
              {locale === "fr"
                ? "L'heure exacte de clôture n'était pas publiée dans l'avis initial ; vérifiez le fuseau acheteur avant soumission."
                : "Exact closing time was not published in the notice; verify buyer timezone before final submission."}
            </div>
          </div>
        ) : null}

        {readiness.missing_documents.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-raised/50 px-3.5 py-2.5 text-xs">
            <FileWarning className="h-4 w-4 shrink-0 text-caution" aria-hidden="true" />
            <span className="font-medium text-secondary">
              {t("readiness.missingDocs")}:
            </span>
            {readiness.missing_documents.map((doc) => (
              <span
                key={doc}
                className="rounded-md border border-caution/30 bg-caution/10 px-2 py-0.5 font-mono text-[11px] text-caution"
              >
                {doc}
              </span>
            ))}
          </div>
        ) : null}

        {onNavigateTab ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3.5">
            <button
              type="button"
              onClick={() => onNavigateTab("sourcing")}
              className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
            >
              <span>
                {locale === "fr"
                  ? "Comparer fournisseurs & coûts"
                  : "Compare Suppliers & Landed Cost"}
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab("governance")}
              className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
            >
              <span>
                {locale === "fr"
                  ? "Approuver sections & exporter"
                  : "Approve Sections & Export"}
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </section>

      {/* Unified Opportunity & Clause Research Hub */}
      <ClauseSearchPanel
        refreshKey={refreshKey}
        externalCountry={selectedCountry}
        onOpenMarket={onNavigateTab ? () => onNavigateTab("market") : undefined}
        onTenderImported={onTenderImported}
      />

      {/* Pipeline Stepper */}
      <PipelineStepper
        currentVersionNumber={readiness.current_version_number}
        status={readiness.status}
        recommendation={readiness.recommendation}
      />

      {/* Addendum Diff & One-Click COR1 v2 Ingest (Trial Seed) or Live Monitoring Notice */}
      {readiness.is_simulated_seed ? (
        <AddendumDiffPanel
          tenderId={tenderId}
          currentVersionNumber={readiness.current_version_number}
          refreshKey={refreshKey}
          userTimezone={userTimezone}
          onIngestSuccess={onDataChanged}
        />
      ) : (
        <section className="glass-panel rounded-2xl p-5">
          <div className="font-mono text-xs font-semibold text-success uppercase">
            {locale === "fr" ? "Avis importé" : "Imported notice"} · v
            {readiness.current_version_number}
          </div>
          <p className="mt-1 text-xs text-secondary">
            {locale === "fr"
              ? "Importé depuis un portail public de marchés. Les additifs ne sont pas surveillés : vérifiez l'avis officiel."
              : "Imported from a public procurement portal. Addenda are not monitored: check the official notice."}
          </p>
        </section>
      )}

      {/* Procurement Portal Connector Registry */}
      <ConnectorRegistryPanel
        onSelectCountry={(code) => {
          setSelectedCountry(code);
          document
            .getElementById("unified-research-hub")
            ?.scrollIntoView({ behavior: "smooth" });
        }}
      />
    </div>
  );
}
