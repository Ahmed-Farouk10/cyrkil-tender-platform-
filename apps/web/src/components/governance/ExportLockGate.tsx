"use client";

import { useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  FileCheck2,
  FileWarning,
  Lock,
  ShieldAlert,
} from "lucide-react";
import { BffHttpError, exportBidPackage } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type {
  DraftPreviewResponse,
  ExportBlockedDetail,
  ExportSuccessResponse,
} from "@/lib/types";

interface ExportLockGateProps {
  tenderId: string;
  onDataChanged: () => void;
}

function isExportBlockedDetail(detail: unknown): detail is ExportBlockedDetail {
  return (
    typeof detail === "object" &&
    detail !== null &&
    "code" in detail &&
    typeof (detail as { code?: unknown }).code === "string"
  );
}

export function ExportLockGate({ tenderId, onDataChanged }: ExportLockGateProps) {
  const { t } = useI18n();
  const [loadingOfficial, setLoadingOfficial] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [blocked, setBlocked] = useState<ExportBlockedDetail | null>(null);
  const [success, setSuccess] = useState<ExportSuccessResponse | null>(null);
  const [preview, setPreview] = useState<DraftPreviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleOfficialExport() {
    setLoadingOfficial(true);
    setBlocked(null);
    setSuccess(null);
    setError(null);
    try {
      const res = await exportBidPackage(tenderId, false);
      if (res.submittable) {
        setSuccess(res);
        onDataChanged();
      }
    } catch (err) {
      if (err instanceof BffHttpError && err.status === 409) {
        if (isExportBlockedDetail(err.detail)) {
          setBlocked(err.detail);
        } else {
          setError(err.message);
        }
      } else {
        setError(err instanceof BffHttpError ? err.message : String(err));
      }
    } finally {
      setLoadingOfficial(false);
    }
  }

  async function handleDraftPreview() {
    setLoadingPreview(true);
    setPreview(null);
    setError(null);
    try {
      const res = await exportBidPackage(tenderId, true);
      if (!res.submittable) {
        setPreview(res);
      }
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoadingPreview(false);
    }
  }

  return (
    <section
      className="glass-panel rounded-2xl p-6"
      data-testid="export-lock-gate"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-default)] pb-4">
        <div className="flex items-center gap-2.5">
          <Lock className="h-5 w-5 text-[var(--accent-premium)]" />
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
              Export Lock Gate
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Stale-version &amp; supplier compliance enforcement before official submission
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={loadingPreview || loadingOfficial}
            data-testid="export-preview-btn"
            onClick={() => void handleDraftPreview()}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent-highlight)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <FileWarning className="h-4 w-4 text-amber-400" />
            Draft Preview (Non-Submittable)
          </button>

          <button
            type="button"
            disabled={loadingOfficial || loadingPreview}
            data-testid="export-official-btn"
            onClick={() => void handleOfficialExport()}
            className="btn-cta inline-flex items-center gap-2 px-5 py-2 text-xs"
          >
            <FileCheck2 className="h-4 w-4" />
            Export Official Bid Package
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {t("common.error")}: {error}
        </div>
      )}

      {/* 409 Governance Blocker Card */}
      {blocked && (
        <div
          data-testid="export-blocked-card"
          className="mt-5 rounded-xl border border-rose-500/45 bg-rose-500/10 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/30 pb-3">
            <div className="flex items-center gap-2 text-rose-300">
              <AlertOctagon className="h-5 w-5 text-rose-400" />
              <h3 className="text-sm font-semibold">{t("governance.blockedTitle")}</h3>
            </div>
            <span className="rounded-full border border-rose-500/40 bg-rose-500/20 px-3 py-0.5 font-mono text-xs font-semibold text-rose-200">
              {blocked.code} · v{blocked.current_tender_version}
            </span>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                Blocking Sections ({blocked.blocking_sections.length})
              </h4>
              <ul className="mt-2 space-y-2 text-xs">
                {blocked.blocking_sections.map((sec) => (
                  <li
                    key={sec.section_id}
                    className="rounded-lg border border-rose-500/30 bg-[var(--bg-surface)] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono font-semibold text-[var(--text-primary)]">
                      <span>{sec.section_key}</span>
                      <span className="text-[11px] text-rose-300">{sec.status}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                      Reviewer: {sec.assigned_reviewer_name ?? "Unassigned"}
                    </p>
                    {sec.missing_items.length > 0 && (
                      <p className="mt-1 font-mono text-[10px] text-amber-300">
                        Missing: {sec.missing_items.join(", ")}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                Missing Documents ({blocked.missing_documents.length})
              </h4>
              {blocked.missing_documents.length === 0 ? (
                <p className="mt-2 text-xs text-[var(--text-muted)]">None</p>
              ) : (
                <ul className="mt-2 space-y-1.5 text-xs">
                  {blocked.missing_documents.map((doc, idx) => (
                    <li
                      key={`${doc}-${idx}`}
                      className="rounded-lg border border-amber-500/30 bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px] text-amber-300"
                    >
                      {doc}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                Non-Compliant Suppliers ({blocked.non_compliant_suppliers.length})
              </h4>
              {blocked.non_compliant_suppliers.length === 0 ? (
                <p className="mt-2 text-xs text-[var(--text-muted)]">None</p>
              ) : (
                <ul className="mt-2 space-y-2 text-xs">
                  {blocked.non_compliant_suppliers.map((sup) => (
                    <li
                      key={sup.supplier_id}
                      className="rounded-lg border border-rose-500/30 bg-[var(--bg-surface)] p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold text-[var(--text-primary)]">
                        <span>{sup.legal_name}</span>
                        <span className="font-mono text-[10px] text-rose-300">
                          {sup.compliance_status}
                        </span>
                      </div>
                      {sup.gap_reasons.length > 0 && (
                        <p className="mt-1 text-[11px] text-rose-200/80">
                          {sup.gap_reasons.join("; ")}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 200 OK Official Export Success Card */}
      {success && (
        <div
          data-testid="export-success-card"
          className="mt-5 rounded-xl border border-emerald-500/45 bg-emerald-500/10 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-300">
              <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              <h3 className="text-sm font-semibold">
                Official Submittable Bid Package Exported
              </h3>
            </div>
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/20 px-3 py-0.5 font-mono text-xs font-semibold text-emerald-200">
              Tender v{success.tender_version_number}
            </span>
          </div>
          <div className="mt-3 rounded-lg border border-emerald-500/30 bg-[var(--bg-surface)] p-3 font-mono text-xs">
            <span className="text-[var(--text-muted)]">package_sha256: </span>
            <span className="break-all text-emerald-300">
              {success.package_sha256}
            </span>
          </div>
        </div>
      )}

      {/* Draft Preview Watermarked Card */}
      {preview && (
        <div
          data-testid="export-preview-card"
          className="mt-5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 pb-3">
            <div className="flex items-center gap-2 text-amber-300">
              <ShieldAlert className="h-5 w-5 text-amber-400" />
              <h3 className="font-mono text-sm font-bold uppercase tracking-wider">
                {preview.watermark}
              </h3>
            </div>
            <span className="font-mono text-xs text-amber-200">
              v{preview.tender_version_number} · submittable: false
            </span>
          </div>
          <p className="mt-3 text-xs text-amber-200/90">
            Blocking sections remaining: {preview.blocking_sections.length} · Missing
            documents: {preview.missing_documents.length}
          </p>
        </div>
      )}
    </section>
  );
}
