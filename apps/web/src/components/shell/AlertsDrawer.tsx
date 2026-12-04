"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { Button, Drawer, EmptyState, Skeleton, StatusBadge } from "@/components/ui";
import { compareSuppliers, getQualificationFile, listSupplyOptions, listTenderAlerts } from "@/lib/bffClient";
import { formatMoney, formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import { appHref } from "@/lib/navigation";
import type { Locale, OutboxAlertItem, SupplyBasis } from "@/lib/types";

interface AlertsDrawerProps {
  open: boolean;
  onClose: () => void;
  tenderId: string;
  refreshKey: number;
  onAlertsCountChange?: (pendingCount: number) => void;
}

const LIFECYCLE_LABELS: Record<Locale, Record<string, string>> = {
  en: {
    TENDER_NOTICE_CANCELLED: "Notice cancelled at source",
    TENDER_NOTICE_AWARDED: "Contract awarded at source",
    TENDER_NOTICE_CLOSED: "Notice closed at source",
    TENDER_AWARD_UPDATED: "Award details updated",
    NEW_VERSION: "New tender version published",
    TENDER_VERSION_CREATED: "New tender version published",
  },
  fr: {
    TENDER_NOTICE_CANCELLED: "Avis annulé à la source",
    TENDER_NOTICE_AWARDED: "Marché attribué à la source",
    TENDER_NOTICE_CLOSED: "Avis clos à la source",
    TENDER_AWARD_UPDATED: "Détails d'attribution mis à jour",
    NEW_VERSION: "Nouvelle version publiée",
    TENDER_VERSION_CREATED: "Nouvelle version publiée",
  },
};

function formatAlertTitle(eventType: string, locale: Locale): string {
  const key = eventType.toUpperCase();
  return LIFECYCLE_LABELS[locale][key] ?? codeLabel(eventType, locale);
}

/** Plain title and count for a supply-route alert, e.g. "Import duty changed" and "2 supply options to re-check". */
function routeAlertText(
  payload: Record<string, unknown>,
  t: (key: string) => string
): { title: string; detail: string } {
  const change = payload.change;
  const what = typeof payload.what === "string" ? payload.what : null;
  const count = Array.isArray(payload.option_ids) ? payload.option_ids.length : 0;
  const base =
    change === "duty"
      ? t("alerts.route.duty")
      : change === "origin_eligibility"
        ? t("alerts.route.origin")
        : t("alerts.route.requirement");
  const title = change === "duty" || !what ? base : `${base} · ${what}`;
  const noun = count === 1 ? t("alerts.route.optionOne") : t("alerts.route.optionMany");
  return { title, detail: `${count} ${noun}` };
}

interface OpportunityContext {
  cheapest: { total: string; currency: string; basis: SupplyBasis } | null;
  /** qualification is null when the file could not be read: it is shown as missing, never guessed. */
  suppliers: Array<{ id: string; name: string; qualification: "VERIFIED" | "TO_CONFIRM" | null }>;
}

export function AlertsDrawer({
  open,
  onClose,
  tenderId,
  refreshKey,
  onAlertsCountChange,
}: AlertsDrawerProps) {
  const { locale, t } = useI18n();
  const [alerts, setAlerts] = useState<OutboxAlertItem[]>([]);
  const [deliveryDisabled, setDeliveryDisabled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [context, setContext] = useState<OpportunityContext | null>(null);
  const [contextFailed, setContextFailed] = useState(false);

  const fetchContext = useCallback(async () => {
    setContextFailed(false);
    try {
      const [options, comparison] = await Promise.all([
        listSupplyOptions(tenderId),
        compareSuppliers(tenderId),
      ]);
      const top = options.options.find(
        (o) => o.rank === 1 && o.landed_total !== null && o.landed_total_currency !== null
      );
      const seen = new Map<string, string>();
      for (const item of comparison.items) {
        if (!seen.has(item.supplier_id)) seen.set(item.supplier_id, item.legal_name);
      }
      const suppliers = await Promise.all(
        [...seen.entries()].slice(0, 3).map(async ([id, name]) => {
          try {
            const file = await getQualificationFile(id);
            const verified = [
              file.documents_status,
              file.capacity_status,
              file.quantity_status,
              file.lead_time_status,
            ].every((status) => status === "VERIFIED");
            return { id, name, qualification: verified ? ("VERIFIED" as const) : ("TO_CONFIRM" as const) };
          } catch {
            return { id, name, qualification: null };
          }
        })
      );
      setContext({
        cheapest:
          top && top.landed_total && top.landed_total_currency
            ? { total: top.landed_total, currency: top.landed_total_currency, basis: top.option.basis }
            : null,
        suppliers,
      });
    } catch {
      setContextFailed(true);
    }
  }, [tenderId]);

  useEffect(() => {
    if (open) void fetchContext();
  }, [open, fetchContext, refreshKey]);

  const fetchAlerts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listTenderAlerts(tenderId);
      setAlerts(res.alerts);
      setDeliveryDisabled(res.delivery === "disabled");
      const pendingCount = res.alerts.filter(
        (a) => a.status.toUpperCase() === "PENDING"
      ).length;
      onAlertsCountChange?.(pendingCount);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load alerts");
    } finally {
      setLoading(false);
    }
  }, [tenderId, onAlertsCountChange]);

  useEffect(() => {
    void fetchAlerts();
  }, [fetchAlerts, refreshKey]);

  useEffect(() => {
    if (!open) return;

    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let refetchTimer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;

    const connect = () => {
      es = new EventSource("/api/bff/alerts/stream?once=false");
      es.onopen = () => {
        attempt = 0;
        setSseConnected(true);
      };
      es.onmessage = () => {
        if (refetchTimer !== undefined) {
          clearTimeout(refetchTimer);
        }
        refetchTimer = setTimeout(() => {
          refetchTimer = undefined;
          void fetchAlerts();
        }, 1_000);
      };
      es.onerror = () => {
        setSseConnected(false);
        if (es?.readyState === EventSource.CLOSED) {
          es.close();
          const delay = Math.min(30_000, 2_000 * 2 ** attempt++);
          retryTimer = setTimeout(connect, delay);
        }
      };
    };
    connect();

    return () => {
      clearTimeout(retryTimer);
      clearTimeout(refetchTimer);
      es?.close();
      setSseConnected(false);
    };
  }, [open, fetchAlerts]);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      side="right"
      title={t("audit.alertsTitle")}
      description={
        sseConnected
          ? locale === "fr"
            ? "Mise à jour en direct"
            : "Updating live"
          : locale === "fr"
            ? "Prêt à actualiser"
            : "Ready to refresh"
      }
      data-testid="alerts-drawer"
      footer={
        <Button size="sm" loading={loading} onClick={() => void fetchAlerts()}>
          <RefreshCw className="h-4 w-4 motion-safe:animate-none" aria-hidden="true" />
          {t("common.refresh")}
        </Button>
      }
    >
      <div className="space-y-4">
        {deliveryDisabled ? (
          <p className="rounded-md border border-border bg-surface-raised px-3 py-2 text-xs text-muted">
            {locale === "fr"
              ? "Les notifications sont enregistrées ici ; l'envoi externe n'est pas activé sur ce déploiement."
              : "Notifications are recorded here; external delivery is not enabled on this deployment."}
          </p>
        ) : null}

        <section
          className="space-y-2 rounded-md border border-border p-4 text-sm"
          data-testid="alerts-opportunity-context"
        >
          <h3 className="text-sm font-semibold text-foreground">{t("alerts.context.title")}</h3>
          {contextFailed ? (
            <p className="text-xs text-muted">{t("alerts.context.loadFailed")}</p>
          ) : context === null ? null : context.cheapest === null && context.suppliers.length === 0 ? (
            <p className="text-xs text-muted">{t("alerts.context.none")}</p>
          ) : (
            <>
              {context.cheapest ? (
                <p className="text-foreground">
                  <span className="text-muted">{t("alerts.context.cheapest")}: </span>
                  <span className="tabular-nums font-medium">
                    {formatMoney(context.cheapest.total, context.cheapest.currency, locale)}
                  </span>{" "}
                  <span className="text-xs text-muted">
                    (
                    {context.cheapest.basis === "CONFIRMED"
                      ? t("alerts.context.confirmed")
                      : t("alerts.context.estimate")}
                    )
                  </span>
                </p>
              ) : null}
              {context.suppliers.length > 0 ? (
                <div>
                  <p className="text-muted">{t("alerts.context.suppliers")}</p>
                  <ul className="mt-1 space-y-1">
                    {context.suppliers.map((supplier) => (
                      <li key={supplier.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-foreground [overflow-wrap:anywhere]">{supplier.name}</span>
                        <span className="text-xs text-secondary">
                          {supplier.qualification === "VERIFIED"
                            ? t("alerts.context.qualified")
                            : supplier.qualification === "TO_CONFIRM"
                              ? t("alerts.context.toConfirm")
                              : t("market.signals.statusMissing")}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          )}
        </section>

        {error ? (
          <EmptyState
            tone="error"
            title={locale === "fr" ? "Impossible de charger les alertes" : "Could not load alerts"}
            description={error}
            action={
              <Button onClick={() => void fetchAlerts()}>
                {locale === "fr" ? "Réessayer" : "Retry"}
              </Button>
            }
          />
        ) : loading && alerts.length === 0 ? (
          <Skeleton lines={3} />
        ) : alerts.length === 0 ? (
          <EmptyState
            title={
              locale === "fr"
                ? "Aucune alerte pour cet appel d'offres"
                : "No alerts for this tender yet"
            }
          />
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {alerts.map((alert) => {
              const isCancelled = alert.status.toUpperCase() === "CANCELLED";
              const statusLabel =
                alert.status.toUpperCase() === "PENDING"
                  ? locale === "fr"
                    ? "Enregistré"
                    : "Recorded"
                  : undefined;
              const reason =
                typeof alert.payload_json?.reason === "string"
                  ? alert.payload_json.reason
                  : null;
              const versionNumber =
                typeof alert.payload_json?.version_number === "number"
                  ? alert.payload_json.version_number
                  : null;
              const route =
                alert.event_type.toUpperCase() === "SUPPLY_ROUTE_AFFECTED"
                  ? routeAlertText(alert.payload_json ?? {}, t)
                  : null;

              const inner = (
                <div className="space-y-1.5 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <span
                      title={alert.event_type}
                      className={
                        isCancelled
                          ? "font-medium text-muted line-through"
                          : "font-medium text-foreground"
                      }
                    >
                      {route ? route.title : formatAlertTitle(alert.event_type, locale)}
                    </span>
                    <StatusBadge code={alert.status} label={statusLabel} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums text-muted">
                    {versionNumber !== null ? (
                      <span className="font-medium text-accent-text">v{versionNumber}</span>
                    ) : null}
                    <span>
                      {formatReadableDate(alert.scheduled_for_utc ?? alert.created_at, {
                        locale,
                      })}
                    </span>
                  </div>
                  {route ? <p className="text-xs text-secondary">{route.detail}</p> : null}
                  {reason ? <p className="text-xs text-secondary">{reason}</p> : null}
                </div>
              );

              return (
                <li key={alert.id} className={isCancelled ? "opacity-75" : undefined}>
                  {alert.tender_id ? (
                    <Link
                      href={appHref("workspace", alert.tender_id)}
                      onClick={onClose}
                      className="block p-4 transition-colors hover:bg-surface-raised"
                    >
                      {inner}
                    </Link>
                  ) : (
                    <div className="p-4">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Drawer>
  );
}
