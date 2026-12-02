"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Factory,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { BffHttpError, compareSuppliers } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { SupplierComparisonItem, SupplierComparisonResponse } from "@/lib/types";

interface SupplierComparisonMatrixProps {
  tenderId: string;
  refreshKey: number;
}

function sanctionsBadgeStyle(status: string): string {
  switch (status) {
    case "CLEAR":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-400";
    case "NEEDS_REVIEW":
      return "border-amber-500/40 bg-amber-500/15 text-amber-400";
    case "FLAGGED":
    case "BLOCKED":
      return "border-rose-500/40 bg-rose-500/15 text-rose-400";
    default:
      return "border-[var(--border-default)] bg-[var(--bg-surface-raised)] text-[var(--text-secondary)]";
  }
}

function complianceBadgeStyle(status: string): string {
  return status === "COMPLIANT"
    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
    : "border-rose-500/40 bg-rose-500/15 text-rose-400";
}

function roleBadgeStyle(role: string): string {
  switch (role) {
    case "FACTORY":
      return "border-cyan-500/40 bg-cyan-500/15 text-cyan-300";
    case "TRADER":
      return "border-amber-500/40 bg-amber-500/15 text-amber-300";
    case "AGENT":
      return "border-slate-500/40 bg-slate-500/15 text-slate-300";
    default:
      return "border-[var(--border-default)] bg-[var(--bg-surface-raised)] text-[var(--text-secondary)]";
  }
}

export function SupplierComparisonMatrix({
  tenderId,
  refreshKey,
}: SupplierComparisonMatrixProps) {
  const { t } = useI18n();
  const [data, setData] = useState<SupplierComparisonResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadComparison = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await compareSuppliers(tenderId);
      setData(res);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenderId]);

  useEffect(() => {
    void loadComparison();
  }, [loadComparison, refreshKey]);

  return (
    <section
      className="glass-panel rounded-2xl p-6"
      data-testid="supplier-comparison-matrix"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-default)] pb-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
            {t("suppliers.title")}
          </h2>
          {data && (
            <p className="mt-0.5 font-mono text-xs text-[var(--text-muted)]">
              Version v{data.version_number} · Bid validity: {data.bid_validity_days} days
              {data.validity_end_date ? ` (until ${data.validity_end_date})` : ""} ·{" "}
              {data.total_suppliers} suppliers
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void loadComparison()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent-highlight)] hover:text-[var(--text-primary)] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("common.refresh")}
        </button>
      </div>

      {error && (
        <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {t("common.error")}: {error}
        </div>
      )}

      {loading && !data ? (
        <div className="py-8 text-center text-sm text-[var(--text-muted)]">
          {t("common.loading")}
        </div>
      ) : data && data.items.length === 0 ? (
        <div className="py-8 text-center text-sm text-[var(--text-muted)]">
          No supplier evaluations found for this tender version.
        </div>
      ) : data ? (
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          {data.items.map((item: SupplierComparisonItem) => (
            <article
              key={item.evaluation_id}
              data-testid={`supplier-card-${item.supplier_id}`}
              className="flex flex-col justify-between rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5"
            >
              <div className="space-y-4">
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-[var(--text-primary)]">
                        {item.legal_name}
                      </h3>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${roleBadgeStyle(item.supplier_role)}`}
                      >
                        {item.is_direct_factory && <Factory className="h-3 w-3" />}
                        {item.supplier_role}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-xs text-[var(--text-muted)]">
                      Origin: {item.origin_country}
                      {item.lei_or_reg_number ? ` · Reg: ${item.lei_or_reg_number}` : ""}
                      {item.boq_item_code ? ` · BoQ: ${item.boq_item_code}` : ""}
                    </p>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-xs font-semibold ${complianceBadgeStyle(item.compliance_status)}`}
                  >
                    {item.compliance_status === "COMPLIANT" ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5" />
                    )}
                    {item.compliance_status}
                  </span>
                </div>

                {/* Sanctions */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-2 text-xs">
                  <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <ShieldAlert className="h-3.5 w-3.5 text-[var(--accent-highlight)]" />
                    {t("suppliers.sanctions")}
                  </span>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${sanctionsBadgeStyle(item.sanctions_screening_status)}`}
                    >
                      {item.sanctions_screening_status}
                    </span>
                    {item.sanctions_source && (
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {item.sanctions_source}
                      </span>
                    )}
                  </div>
                </div>

                {/* Gap Reasons */}
                {item.gap_reasons.length > 0 && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3">
                    <p className="text-xs font-semibold text-rose-300">
                      Compliance Gaps ({item.gap_reasons.length})
                    </p>
                    <ul className="mt-1 space-y-1 text-xs text-rose-200/90">
                      {item.gap_reasons.map((gap, idx) => (
                        <li key={`${gap}-${idx}`}>• {gap}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Certificates */}
                <div>
                  <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    {t("suppliers.certs")} ({item.certificates.length})
                  </h4>
                  <div className="mt-2 space-y-1.5">
                    {item.certificates.map((cert) => (
                      <div
                        key={cert.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[var(--text-primary)]">
                            {cert.cert_code}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {cert.cert_scope}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[11px]">
                          <span
                            className={
                              cert.is_expiring_before_validity_end
                                ? "text-amber-400"
                                : "text-[var(--text-secondary)]"
                            }
                          >
                            Exp: {cert.expires_at}
                          </span>
                          {cert.is_expiring_before_validity_end && (
                            <AlertTriangle
                              className="h-3.5 w-3.5 text-amber-400"
                              aria-label="Expires before bid validity end"
                            />
                          )}
                          <span
                            className={
                              cert.is_verified ? "text-emerald-400" : "text-amber-400"
                            }
                          >
                            {cert.verification_status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                  {item.missing_certs.length > 0 && (
                    <p className="mt-1.5 font-mono text-[11px] text-rose-400">
                      Missing: {item.missing_certs.join(", ")}
                    </p>
                  )}
                </div>

                {/* Landed Cost Quotes */}
                <div>
                  <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    Landed Cost Quotes ({item.landed_cost_quotes.length})
                  </h4>
                  {item.landed_cost_quotes.length === 0 ? (
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      No landed cost quotes attached.
                    </p>
                  ) : (
                    <div className="mt-2 space-y-2">
                      {item.landed_cost_quotes.map((quote) => (
                        <div
                          key={quote.id}
                          className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                                  quote.pricing_basis === "CONFIRMED_QUOTE"
                                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                                    : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                                }`}
                              >
                                {quote.pricing_basis}
                              </span>
                              <span className="font-mono text-[var(--text-secondary)]">
                                {quote.incoterm} · {quote.transit_days}d
                              </span>
                            </div>
                            <span className="font-mono text-sm font-bold tabular-nums text-[var(--text-primary)]">
                              {quote.total_landed_cost} {quote.currency}
                            </span>
                          </div>
                          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11px] text-[var(--text-muted)] sm:grid-cols-3">
                            <span>Goods: {quote.goods_value}</span>
                            <span>Freight: {quote.freight_cost}</span>
                            <span>Ins: {quote.insurance_cost}</span>
                            <span>Duty: {quote.customs_duty}</span>
                            <span>Handling: {quote.handling_inland_cost}</span>
                            <span>BG Fee: {quote.bank_guarantee_fee}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </section>
  );
}
