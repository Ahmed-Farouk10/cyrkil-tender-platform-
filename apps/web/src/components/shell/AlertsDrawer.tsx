"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { Button, Drawer, EmptyState, Skeleton, StatusBadge } from "@/components/ui";
import { listTenderAlerts } from "@/lib/bffClient";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import { appHref } from "@/lib/navigation";
import type { Locale, OutboxAlertItem } from "@/lib/types";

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
                      {formatAlertTitle(alert.event_type, locale)}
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
