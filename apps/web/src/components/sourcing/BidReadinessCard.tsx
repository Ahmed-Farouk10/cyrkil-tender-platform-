"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { buttonClass, Button, EmptyState, Panel, Skeleton, StatusBadge } from "@/components/ui";
import { BffHttpError, getBidReadiness } from "@/lib/bffClient";
import { formatBuyerDeadline, formatUserDeadline } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import { appHref } from "@/lib/navigation";
import type { BidReadinessResponse } from "@/lib/types";

interface BidReadinessCardProps {
  tenderId: string;
  refreshKey: number;
}

export function BidReadinessCard({ tenderId, refreshKey }: BidReadinessCardProps) {
  const { locale, t } = useI18n();
  const isFr = locale === "fr";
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

  const totalScreened = data
    ? data.sanctions_gate_summary.clear_count +
      data.sanctions_gate_summary.needs_review_count +
      data.sanctions_gate_summary.flagged_count +
      data.sanctions_gate_summary.blocked_count
    : 0;

  return (
    <Panel
      data-testid="bid-readiness-card"
      title={t("readiness.title")}
      description={
        data ? (
          <span className="flex flex-wrap items-center gap-2">
            {data.seed_badge ? <StatusBadge code="SIMULATED_TRIAL_SEED" /> : null}
            <span className="tabular-nums">v{data.current_version_number}</span>
            <span>·</span>
            <StatusBadge code={data.status} />
          </span>
        ) : undefined
      }
      actions={
        <>
          {data ? (
            <StatusBadge
              code={data.recommendation}
              data-testid="readiness-recommendation"
            />
          ) : null}
          <Button size="sm" loading={loading} onClick={() => void loadReadiness()}>
            <RefreshCw className="h-4 w-4 motion-safe:animate-none" aria-hidden="true" />
            {t("common.refresh")}
          </Button>
        </>
      }
    >
      {error ? (
        <EmptyState
          tone="error"
          title={isFr ? "Impossible de charger la préparation" : "Could not load bid readiness"}
          description={error}
          action={
            <Button onClick={() => void loadReadiness()}>
              {isFr ? "Réessayer" : "Retry"}
            </Button>
          }
        />
      ) : loading && !data ? (
        <Skeleton lines={4} />
      ) : data ? (
        <div className="space-y-6">
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {/* Deadline */}
            <div className="min-w-0 space-y-2">
              <p className="text-xs font-medium text-muted">{t("readiness.deadline")}</p>
              <div className="space-y-1 text-sm">
                <p className="font-medium tabular-nums text-foreground">
                  {formatBuyerDeadline(data.deadline_summary, locale)}
                </p>
                <p className="text-xs text-muted">
                  {t("readiness.buyerTz")}:{" "}
                  {data.deadline_summary.buyer_timezone ??
                    (isFr ? "Non publié" : "Not published")}
                </p>
                <p className="text-xs tabular-nums text-secondary">
                  {t("readiness.userTz")} ({data.deadline_summary.user_timezone}):{" "}
                  {formatUserDeadline(data.deadline_summary, locale)}
                </p>
                <div className="pt-1">
                  <StatusBadge code={data.deadline_summary.deadline_status} />
                </div>
                {data.deadline_summary.warnings.length > 0 ? (
                  <ul className="space-y-1 pt-1 text-xs text-caution">
                    {data.deadline_summary.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>

            {/* Suppliers */}
            <div className="min-w-0 space-y-2">
              <p className="text-xs font-medium text-muted">
                {isFr ? "Fournisseurs" : "Suppliers"}
              </p>
              <div className="flex flex-wrap items-baseline gap-3">
                <span className="text-2xl font-semibold tabular-nums text-success">
                  {data.supplier_summary.compliant_count}
                </span>
                <span className="text-sm text-secondary">
                  {isFr ? "conformes" : "compliant"}
                </span>
                <span className="text-lg font-semibold tabular-nums text-critical">
                  {data.supplier_summary.non_compliant_count}
                </span>
                <span className="text-sm text-secondary">
                  {isFr ? "non conformes" : "non-compliant"}
                </span>
              </div>
              <p className="text-xs tabular-nums text-muted">
                {isFr
                  ? `Total évalué : ${data.supplier_summary.total_evaluations}`
                  : `Total evaluated: ${data.supplier_summary.total_evaluations}`}
              </p>
            </div>

            {/* Local Partners */}
            <div className="min-w-0 space-y-2">
              <p className="text-xs font-medium text-muted">
                {isFr ? "Partenaires locaux" : "Local partners"}
              </p>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-semibold tabular-nums text-foreground">
                  {data.partner_summary.eligible_count}
                </span>
                <span className="text-sm tabular-nums text-secondary">
                  / {data.partner_summary.total_evaluated}{" "}
                  {isFr ? "éligibles" : "eligible"}
                </span>
              </div>
              <p className="text-xs text-muted">
                {isFr
                  ? "Vérification humaine requise avant engagement."
                  : "Requires human verification before commitment."}
              </p>
            </div>

            {/* Sanctions check */}
            <div className="min-w-0 space-y-2">
              <p className="text-xs font-medium text-muted">
                {t("readiness.sanctionsGate")}
              </p>
              {totalScreened === 0 ? (
                <div className="space-y-2">
                  <StatusBadge
                    code="PENDING"
                    tone="neutral"
                    label={isFr ? "Pas encore vérifié" : "Not screened yet"}
                  />
                  <p className="text-xs text-muted">
                    {isFr
                      ? "Aucun fournisseur ou partenaire vérifié pour le moment."
                      : "No suppliers or partners have been screened yet."}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <StatusBadge code={data.sanctions_gate_summary.status} />
                  <div className="grid grid-cols-2 gap-1 text-xs tabular-nums text-secondary">
                    <span>
                      {isFr ? "Sans alerte" : "Clear"}: {data.sanctions_gate_summary.clear_count}
                    </span>
                    <span>
                      {isFr ? "À vérifier" : "Review"}:{" "}
                      {data.sanctions_gate_summary.needs_review_count}
                    </span>
                    <span>
                      {isFr ? "Signalé" : "Flagged"}: {data.sanctions_gate_summary.flagged_count}
                    </span>
                    <span>
                      {isFr ? "Bloqué" : "Blocked"}: {data.sanctions_gate_summary.blocked_count}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Missing Documents */}
          <div className="space-y-3 border-t border-border pt-4">
            <h3 className="text-xs font-medium text-muted">
              {t("readiness.missingDocs")} ({data.missing_documents.length})
            </h3>
            {data.missing_documents.length === 0 ? (
              <p className="text-sm text-success">
                {isFr
                  ? "Tous les documents requis sont présents pour la version active."
                  : "All required documents are present for the active tender version."}
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border">
                {data.missing_documents.map((doc, idx) => {
                  const owner = data.bid_sections.find((s) =>
                    s.missing_items.includes(doc)
                  );
                  return (
                    <li
                      key={`${doc}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{doc}</p>
                        {owner ? (
                          <p className="text-xs text-muted">
                            {codeLabel(owner.section_key, locale)}
                          </p>
                        ) : null}
                      </div>
                      <Link
                        href={appHref("governance", tenderId)}
                        className={buttonClass("secondary", "sm")}
                      >
                        {isFr ? "Aller aux validations" : "Go to sign-offs"}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
