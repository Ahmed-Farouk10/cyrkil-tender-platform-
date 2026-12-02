"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  RefreshCw,
  Send,
  UserCheck,
} from "lucide-react";
import { BffHttpError, listBidSections, transitionBidSection } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { BidSectionItem } from "@/lib/types";

interface BidSectionBoardProps {
  tenderId: string;
  refreshKey: number;
  onDataChanged: () => void;
}

function sectionStatusStyle(status: string): string {
  switch (status) {
    case "APPROVED":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-400";
    case "IN_REVIEW":
      return "border-cyan-500/40 bg-cyan-500/15 text-cyan-300";
    case "NEEDS_REAPPROVAL":
      return "border-amber-500/40 bg-amber-500/15 text-amber-300";
    case "BLOCKED":
      return "border-rose-500/40 bg-rose-500/15 text-rose-400";
    default:
      return "border-[var(--border-default)] bg-[var(--bg-surface-raised)] text-[var(--text-secondary)]";
  }
}

export function BidSectionBoard({
  tenderId,
  refreshKey,
  onDataChanged,
}: BidSectionBoardProps) {
  const { t } = useI18n();
  const [sections, setSections] = useState<BidSectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [rationales, setRationales] = useState<Record<string, string>>({});

  const loadSections = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listBidSections(tenderId);
      setSections(res.sections);
    } catch (err) {
      setErrorBanner(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenderId]);

  useEffect(() => {
    void loadSections();
  }, [loadSections, refreshKey]);

  async function handleTransition(
    sec: BidSectionItem,
    targetStatus: "IN_REVIEW" | "APPROVED",
    clearMissingItems: boolean
  ) {
    setBusyId(sec.id);
    setErrorBanner(null);
    const customRationale = rationales[sec.id]?.trim();
    const rationale =
      customRationale ||
      (targetStatus === "IN_REVIEW"
        ? `Submitted ${sec.section_key} for human governance review.`
        : `Human reviewer verified and approved ${sec.section_key}.`);

    try {
      await transitionBidSection(tenderId, sec.id, {
        target_status: targetStatus,
        expected_version: sec.version,
        rationale,
        clear_missing_items: clearMissingItems,
      });
      await loadSections();
      onDataChanged();
    } catch (err) {
      if (err instanceof BffHttpError && err.status === 409) {
        const detailText =
          typeof err.detail === "string"
            ? err.detail
            : JSON.stringify(err.detail);
        setErrorBanner(
          `Optimistic lock conflict (HTTP 409) on ${sec.section_key}: ${detailText}`
        );
        await loadSections();
      } else {
        setErrorBanner(err instanceof BffHttpError ? err.message : String(err));
      }
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section
      className="glass-panel rounded-2xl p-6"
      data-testid="bid-section-board"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-default)] pb-4">
        <div className="flex items-center gap-2.5">
          <ClipboardCheck className="h-5 w-5 text-[var(--accent-highlight)]" />
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
              {t("governance.title")}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Optimistic-locked section state machine · Human sign-off required
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadSections()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent-highlight)] hover:text-[var(--text-primary)] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("common.refresh")}
        </button>
      </div>

      {errorBanner && (
        <div
          role="alert"
          data-testid="section-transition-error"
          className="mt-4 flex items-start justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="font-mono text-[11px] text-rose-300 underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading && sections.length === 0 ? (
        <div className="py-8 text-center text-sm text-[var(--text-muted)]">
          {t("common.loading")}
        </div>
      ) : (
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {sections.map((sec) => {
            const isBusy = busyId === sec.id;
            const canSubmitReview = sec.status === "DRAFT";
            const canApprove =
              sec.status === "IN_REVIEW" || sec.status === "NEEDS_REAPPROVAL";

            return (
              <article
                key={sec.id}
                data-testid={`bid-section-${sec.section_key}`}
                className="flex flex-col justify-between rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                      {sec.section_key}
                    </h3>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[var(--bg-surface-raised)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                        v{sec.version}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${sectionStatusStyle(sec.status)}`}
                      >
                        {sec.status}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <UserCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                    <span>
                      Reviewer:{" "}
                      <strong className="text-[var(--text-primary)]">
                        {sec.assigned_reviewer_name ?? "Unassigned"}
                      </strong>
                    </span>
                  </div>

                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      Checklist / Missing Items ({sec.missing_items_json.length})
                    </p>
                    {sec.missing_items_json.length === 0 ? (
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        No missing items
                      </p>
                    ) : (
                      <ul className="mt-1.5 space-y-1 text-xs text-amber-300">
                        {sec.missing_items_json.map((item, idx) => (
                          <li
                            key={`${item}-${idx}`}
                            className="rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px]"
                          >
                            {item}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {(canSubmitReview || canApprove) && (
                  <div className="mt-4 space-y-2 border-t border-[var(--border-default)] pt-3">
                    <input
                      type="text"
                      value={rationales[sec.id] ?? ""}
                      onChange={(e) =>
                        setRationales((prev) => ({
                          ...prev,
                          [sec.id]: e.target.value,
                        }))
                      }
                      placeholder={t("governance.rationalePlaceholder")}
                      className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-highlight)] focus:outline-none"
                    />
                    <div className="flex flex-wrap gap-2">
                      {canSubmitReview && (
                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`submit-review-${sec.section_key}`}
                          onClick={() =>
                            void handleTransition(sec, "IN_REVIEW", false)
                          }
                          className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-1.5 text-xs font-medium text-cyan-300 transition hover:bg-cyan-500/25 disabled:opacity-50"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Submit for Review
                        </button>
                      )}
                      {canApprove && (
                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`approve-section-${sec.section_key}`}
                          onClick={() =>
                            void handleTransition(sec, "APPROVED", true)
                          }
                          className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approve Section
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
