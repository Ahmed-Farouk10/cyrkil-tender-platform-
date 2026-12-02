"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileWarning,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
  XCircle,
} from "lucide-react";
import { BffHttpError, getBidReadiness } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { BidReadinessResponse } from "@/lib/types";

interface BidReadinessCardProps {
  tenderId: string;
  refreshKey: number;
}

function getRecommendationBadgeClass(rec: BidReadinessResponse["recommendation"]): string {
  switch (rec) {
    case "GO":
      return "border-success/30 bg-success/10 text-success";
    case "CONDITIONAL_GO":
      return "border-caution/30 bg-caution/10 text-caution";
    case "BLOCKED":
      return "border-critical/30 bg-critical/10 text-critical";
  }
}

function getSanctionsBadgeClass(status: BidReadinessResponse["sanctions_gate_summary"]["status"]): string {
  switch (status) {
    case "CLEAR":
      return "border-success/30 bg-success/10 text-success";
    case "NEEDS_REVIEW":
      return "border-caution/30 bg-caution/10 text-caution";
    case "BLOCKED":
      return "border-critical/30 bg-critical/10 text-critical";
  }
}

function formatReadableDate(
  iso: string | null | undefined,
  timeZone?: string,
  locale?: string
): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  const tag = locale === "fr" ? "fr-FR" : "en-GB";
  try {
    return new Intl.DateTimeFormat(tag, {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      ...(timeZone ? { timeZone } : {}),
    }).format(parsed);
  } catch {
    try {
      return new Intl.DateTimeFormat(tag, {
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

export function BidReadinessCard({ tenderId, refreshKey }: BidReadinessCardProps) {
  const { locale, t } = useI18n();
  const [data, setData] = useState<BidReadinessResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReadiness = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const tz =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : "UTC";
      const res = await getBidReadiness(tenderId, tz);
      setData(res);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenderId]);

  useEffect(() => {
    void loadReadiness();
  }, [loadReadiness, refreshKey]);

  return (
    <section
      className="glass-panel rounded-xl p-6"
      data-testid="bid-readiness-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
              {t("readiness.title")}
            </h2>
            {data?.seed_badge && (
              <span className="rounded-md border border-premium/35 bg-premium/10 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-premium">
                {data.seed_badge}
              </span>
            )}
            {data && (
              <span className="rounded-md border border-border bg-surface-raised px-2 py-0.5 font-mono text-xs text-secondary">
                v{data.current_version_number} · {data.status}
              </span>
            )}
          </div>
          {data && (
            <p className="text-sm text-secondary">
              <span className="font-mono text-xs text-primary">
                {data.external_ref}
              </span>{" "}
              — {data.title}
            </p>
          )}
        </div>

        <div className="flex items-center gap-3">
          {data && (
            <div
              className={`flex items-center gap-2 rounded-md border px-3 py-1 font-mono text-xs font-semibold tracking-wide ${getRecommendationBadgeClass(data.recommendation)}`}
              data-testid="readiness-recommendation"
            >
              {data.recommendation === "GO" ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : data.recommendation === "CONDITIONAL_GO" ? (
                <AlertTriangle className="h-4 w-4" />
              ) : (
                <XCircle className="h-4 w-4" />
              )}
              <span>
                {t("readiness.recommendation")}: {data.recommendation}
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={() => void loadReadiness()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent-highlight)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {t("common.refresh")}
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mt-4 rounded-xl border border-critical/35 bg-critical/10 p-3 text-xs text-critical">
          {t("common.error")}: {error}
        </div>
      )}

      {loading && !data ? (
        <div className="py-8 text-center text-sm text-[var(--text-muted)]">
          {t("common.loading")}
        </div>
      ) : data ? (
        <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {/* Deadline Summary */}
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              <Clock className="h-3.5 w-3.5 text-[var(--accent-highlight)]" />
              <span>{t("readiness.deadline")}</span>
            </div>
            <div className="mt-2 space-y-1 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">{t("readiness.buyerTz")}:</span>
                <span className="font-mono text-[var(--text-primary)]">
                  {data.deadline_summary.buyer_timezone ?? "UNPUBLISHED"}
                </span>
              </div>
              <div className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                {formatReadableDate(
                  data.deadline_summary.closing_at_buyer_tz,
                  data.deadline_summary.buyer_timezone ?? undefined,
                  locale
                )}
              </div>
              <div className="flex justify-between gap-2 pt-1">
                <span className="text-[var(--text-muted)]">{t("readiness.userTz")}:</span>
                <span className="font-mono text-[var(--text-primary)]">
                  {data.deadline_summary.user_timezone}
                </span>
              </div>
              <div className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                {formatReadableDate(
                  data.deadline_summary.closing_at_user_tz,
                  data.deadline_summary.user_timezone,
                  locale
                )}
              </div>
              <div className="pt-1">
                <span className="rounded bg-[var(--bg-surface-raised)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                  {data.deadline_summary.deadline_status}
                </span>
              </div>
              {data.deadline_summary.warnings.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-[11px] text-caution">
                  {data.deadline_summary.warnings.map((w) => (
                    <li key={w}>• {w}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Suppliers */}
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              <span>Suppliers</span>
            </div>
            <div className="mt-3 flex items-baseline gap-3">
              <span className="font-mono text-2xl font-bold tabular-nums text-success">
                {data.supplier_summary.compliant_count}
              </span>
              <span className="text-xs text-[var(--text-secondary)]">compliant</span>
              <span className="font-mono text-lg font-semibold tabular-nums text-critical">
                {data.supplier_summary.non_compliant_count}
              </span>
              <span className="text-xs text-[var(--text-secondary)]">non-compliant</span>
            </div>
            <p className="mt-2 font-mono text-[11px] text-[var(--text-muted)]">
              Total evaluated: {data.supplier_summary.total_evaluations}
            </p>
          </div>

          {/* Local Partners */}
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              <Users className="h-3.5 w-3.5 text-[var(--accent-premium)]" />
              <span>Local Partners</span>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tabular-nums text-[var(--text-primary)]">
                {data.partner_summary.eligible_count}
              </span>
              <span className="text-xs text-[var(--text-secondary)]">
                / {data.partner_summary.total_evaluated} eligible
              </span>
            </div>
            <p className="mt-2 text-[11px] text-[var(--text-muted)]">
              Stage 1 hard-filter + Stage 2 weighted score
            </p>
          </div>

          {/* Sanctions Gate */}
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              <ShieldAlert className="h-3.5 w-3.5 text-caution" />
              <span>{t("readiness.sanctionsGate")}</span>
            </div>
            <div className="mt-2">
              <span
                className={`inline-block rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold ${getSanctionsBadgeClass(data.sanctions_gate_summary.status)}`}
              >
                {data.sanctions_gate_summary.status}
              </span>
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-1 font-mono text-[11px] text-[var(--text-secondary)]">
              <span>CLEAR: {data.sanctions_gate_summary.clear_count}</span>
              <span>REVIEW: {data.sanctions_gate_summary.needs_review_count}</span>
              <span>FLAGGED: {data.sanctions_gate_summary.flagged_count}</span>
              <span>BLOCKED: {data.sanctions_gate_summary.blocked_count}</span>
            </div>
          </div>

          {/* Missing Documents */}
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4 md:col-span-2 lg:col-span-4">
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              <FileWarning className="h-3.5 w-3.5 text-caution" />
              <span>
                {t("readiness.missingDocs")} ({data.missing_documents.length})
              </span>
            </div>
            {data.missing_documents.length === 0 ? (
              <p className="mt-2 text-xs text-success">
                All required documents present for active tender version.
              </p>
            ) : (
              <ul className="mt-2 flex flex-wrap gap-2">
                {data.missing_documents.map((doc, idx) => (
                  <li
                    key={`${doc}-${idx}`}
                    className="rounded-lg border border-caution/30 bg-caution/10 px-2.5 py-1 font-mono text-xs text-caution"
                  >
                    {doc}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
