"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Award,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { BffHttpError, scorePartners } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { PartnerScoreItem, PartnerScoreResponse } from "@/lib/types";

interface PartnerConsortiumPanelProps {
  tenderId: string;
  refreshKey: number;
}

const DEFAULT_GOVERNANCE_NOTICE_EN =
  "Proposal does not alone establish tender eligibility — requires human verification";
const DEFAULT_GOVERNANCE_NOTICE_FR =
  "La proposition n'établit pas à elle seule l'éligibilité à l'appel d'offres — vérification humaine requise";

export function PartnerConsortiumPanel({
  tenderId,
  refreshKey,
}: PartnerConsortiumPanelProps) {
  const { locale, t } = useI18n();
  const isFr = locale === "fr";
  const [data, setData] = useState<PartnerScoreResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const runScoring = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await scorePartners(tenderId);
      setData(res);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenderId]);

  useEffect(() => {
    void runScoring();
  }, [runScoring, refreshKey]);

  return (
    <section
      className="glass-panel rounded-xl p-6"
      data-testid="partner-consortium-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
            {t("partners.title")}
          </h2>
          {data && (
            <p className="mt-0.5 font-mono text-xs tabular-nums text-muted">
              {isFr
                ? `${data.eligible_count} / ${data.total_partners} éligibles · Fin de validité : ${data.validity_end_date}`
                : `${data.eligible_count} / ${data.total_partners} eligible · Validity end: ${data.validity_end_date}`}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void runScoring()}
          disabled={loading}
          className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("partners.recalculate")}
        </button>
      </div>

      {/* Mandatory Human Verification Governance Notice */}
      <div className="mt-4 flex items-center gap-2.5 rounded-lg border border-caution/30 bg-caution/10 px-4 py-2.5 text-xs text-caution">
        <AlertCircle className="h-4 w-4 shrink-0 text-caution" />
        <span>
          {data?.governance_notice ??
            (isFr ? DEFAULT_GOVERNANCE_NOTICE_FR : DEFAULT_GOVERNANCE_NOTICE_EN)}
        </span>
      </div>

      {error && (
        <div className="mt-4 rounded-lg border border-critical/35 bg-critical/10 p-3 text-xs text-critical">
          {t("common.error")}: {error}
        </div>
      )}

      {loading && !data ? (
        <div className="py-8 text-center text-sm text-muted">
          {t("common.loading")}
        </div>
      ) : data && data.items.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-border bg-surface-raised/40 p-6 text-center text-xs text-muted">
          {isFr
            ? "Aucun partenaire de consortium local enregistré pour le pays de cet appel d'offres."
            : "No registered local consortium partners for this tender's country yet."}
        </div>
      ) : data ? (
        <div className="mt-5 space-y-3">
          {data.items.map((partner: PartnerScoreItem) => (
            <article
              key={partner.partner_id}
              data-testid={`partner-card-${partner.partner_id}`}
              className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[var(--bg-surface-raised)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--text-muted)]">
                      #{partner.rank}
                    </span>
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      {partner.legal_name}
                    </h3>
                    <span className="font-mono text-xs text-[var(--text-muted)]">
                      ({partner.country})
                    </span>
                    {partner.eligible ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-success/35 bg-success/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-success">
                        <CheckCircle2 className="h-3 w-3" />
                        {isFr ? "ÉLIGIBLE" : "ELIGIBLE"}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-critical/35 bg-critical/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-critical">
                        <XCircle className="h-3 w-3" />
                        {isFr ? "INÉLIGIBLE (ÉTAPE 1)" : "INELIGIBLE (STAGE 1)"}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[var(--text-muted)]">
                    <span>
                      {isFr ? "Imm. :" : "Reg:"}{" "}
                      {partner.active_registration
                        ? isFr
                          ? "ACTIF"
                          : "ACTIVE"
                        : isFr
                          ? "INACTIF"
                          : "INACTIVE"}
                    </span>
                    <span>
                      {isFr ? "Licence :" : "License:"}{" "}
                      {partner.has_required_license
                        ? isFr
                          ? "OUI"
                          : "YES"
                        : isFr
                          ? "NON"
                          : "NO"}
                    </span>
                    <span>
                      {isFr ? "Exp. fiscale :" : "Tax Exp:"}{" "}
                      {partner.tax_clearance_expires_at}
                    </span>
                    <span>
                      {isFr ? "Sanctions :" : "Sanctions:"}{" "}
                      {partner.sanctions_screening_status}
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  {partner.weighted_score !== null ? (
                    <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 px-3 py-1.5">
                      <Award className="h-4 w-4 text-[var(--accent-highlight)]" />
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          {t("partners.stage2")}
                        </div>
                        <div className="font-mono text-base font-bold tabular-nums text-[var(--text-primary)]">
                          {partner.weighted_score}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-1.5 rounded-xl border border-critical/30 bg-critical/10 px-3 py-1.5 font-mono text-xs text-critical">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      {isFr ? "Disqualifié" : "Disqualified"}
                    </div>
                  )}
                </div>
              </div>

              {partner.disqualification_reasons.length > 0 && (
                <ul className="mt-3 space-y-1 rounded-lg border border-critical/30 bg-critical/10 p-2.5 text-xs text-critical">
                  {partner.disqualification_reasons.map((reason, idx) => (
                    <li key={`${reason}-${idx}`}>• {reason}</li>
                  ))}
                </ul>
              )}

              {partner.dimension_scores && (
                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--border-default)] pt-3 font-mono text-[11px] text-[var(--text-secondary)] sm:grid-cols-4">
                  <span>
                    {isFr ? "Secteur" : "Sector"} ({data.weights.sector_execution ?? "0.35"}):{" "}
                    <strong className="text-[var(--text-primary)]">
                      {partner.dimension_scores.sector_execution}
                    </strong>
                  </span>
                  <span>
                    {isFr ? "Livraison" : "Delivery"} ({data.weights.delivery_reliability ?? "0.25"}):{" "}
                    <strong className="text-[var(--text-primary)]">
                      {partner.dimension_scores.delivery_reliability}
                    </strong>
                  </span>
                  <span>
                    {isFr ? "Finances" : "Finance"} ({data.weights.financial_capacity ?? "0.20"}):{" "}
                    <strong className="text-[var(--text-primary)]">
                      {partner.dimension_scores.financial_capacity}
                    </strong>
                  </span>
                  <span>
                    {isFr ? "Conformité" : "Compliance"} ({data.weights.compliance_maturity ?? "0.20"}):{" "}
                    <strong className="text-[var(--text-primary)]">
                      {partner.dimension_scores.compliance_maturity}
                    </strong>
                  </span>
                </div>
              )}

              {(partner.covers.length > 0 || partner.missing_gaps.length > 0) && (
                <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                  {partner.covers.map((c) => (
                    <span
                      key={c}
                      className="rounded border border-success/30 bg-success/10 px-2 py-0.5 font-mono text-success"
                    >
                      + {c}
                    </span>
                  ))}
                  {partner.missing_gaps.map((g) => (
                    <span
                      key={g}
                      className="rounded border border-caution/30 bg-caution/10 px-2 py-0.5 font-mono text-caution"
                    >
                      {isFr ? "Écart :" : "Gap:"} {g}
                    </span>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      ) : null}
    </section>
  );
}
