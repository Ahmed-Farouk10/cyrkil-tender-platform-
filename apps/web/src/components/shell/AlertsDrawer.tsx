"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Bell, RefreshCw, X, CheckCircle2, Clock, Ban, Radio } from "lucide-react";
import { listTenderAlerts } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import { appHref } from "@/lib/navigation";
import type { OutboxAlertItem } from "@/lib/types";

interface AlertsDrawerProps {
  open: boolean;
  onClose: () => void;
  tenderId: string;
  refreshKey: number;
  onAlertsCountChange?: (pendingCount: number) => void;
}

function getStatusStyle(status: string): {
  badgeClass: string;
  Icon: typeof Clock;
} {
  const upper = status.toUpperCase();
  if (upper === "CANCELLED" || upper === "FAILED") {
    return {
      badgeClass: "border-critical/40 bg-critical/10 text-critical",
      Icon: upper === "FAILED" ? AlertTriangle : Ban,
    };
  }
  if (upper === "DELIVERED") {
    return {
      badgeClass: "border-success/40 bg-success/10 text-success",
      Icon: CheckCircle2,
    };
  }
  return {
    badgeClass: "border-border bg-surface text-secondary",
    Icon: Clock,
  };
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
        // The BFF recycles the stream before the serverless time limit; the browser then
        // reconnects on its own (readyState CONNECTING). Only if it gave up (CLOSED, e.g. a
        // non-200 response) do we retry ourselves, with capped backoff and no error banner.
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

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={t("audit.alertsTitle")}
    >
      <div className="flex h-full w-full max-w-md flex-col border-l border-border bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Bell className="h-4 w-4 text-highlight" aria-hidden="true" />
            <div>
              <h2 className="font-display text-sm font-semibold text-foreground">
                {t("audit.alertsTitle")}
              </h2>
              <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-muted">
                <Radio
                  className={`h-3 w-3 ${sseConnected ? "text-success" : "text-muted"}`}
                  aria-hidden="true"
                />
                <span>
                  {sseConnected
                    ? locale === "fr"
                      ? "Flux SSE connecté"
                      : "SSE stream live"
                    : locale === "fr"
                      ? "Synchronisation BFF"
                      : "BFF polling ready"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void fetchAlerts()}
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-raised px-2.5 py-1.5 text-xs font-medium text-secondary transition hover:border-highlight/50 hover:text-foreground disabled:opacity-50"
              aria-label={t("common.refresh")}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{t("common.refresh")}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-border p-1.5 text-secondary transition hover:border-highlight/50 hover:text-foreground"
              aria-label={locale === "fr" ? "Fermer" : "Close"}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {deliveryDisabled ? (
          <div className="border-b border-border bg-surface-raised/50 px-5 py-2.5 text-[11px] leading-snug text-muted">
            {locale === "fr"
              ? "Les notifications sont enregistrées dans l'outbox ; la livraison n'est pas activée dans ce déploiement."
              : "Notifications are recorded in the outbox; delivery is not enabled in this deployment."}
          </div>
        ) : null}

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {error ? (
            <div className="rounded-xl border border-critical/40 bg-critical/10 p-3 text-xs text-critical">
              {error}
            </div>
          ) : null}

          {alerts.length === 0 && !loading ? (
            <p className="py-8 text-center text-sm text-muted">
              {locale === "fr"
                ? "Aucune alerte enregistrée pour cet appel d'offres."
                : "No outbox alerts recorded for this tender."}
            </p>
          ) : null}

          {alerts.map((alert) => {
            const { badgeClass, Icon } = getStatusStyle(alert.status);
            const isCancelled = alert.status.toUpperCase() === "CANCELLED";
            const statusLabel =
              alert.status.toUpperCase() === "PENDING"
                ? locale === "fr"
                  ? "Enregistré (en attente)"
                  : "Recorded (pending)"
                : codeLabel(alert.status, locale);
            const reason =
              typeof alert.payload_json?.reason === "string"
                ? alert.payload_json.reason
                : null;
            const versionNumber =
              typeof alert.payload_json?.version_number === "number"
                ? alert.payload_json.version_number
                : null;

            const cardContent = (
              <>
                <div className="flex items-start justify-between gap-2">
                  <span
                    title={alert.event_type}
                    className={`text-xs font-semibold ${
                      isCancelled ? "text-muted line-through" : "text-foreground"
                    }`}
                  >
                    {codeLabel(alert.event_type, locale)}
                  </span>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${badgeClass}`}
                  >
                    <Icon className="h-3 w-3" aria-hidden="true" />
                    <span title={alert.status}>{statusLabel}</span>
                  </span>
                </div>

                <div className="mt-2 space-y-1 text-xs text-secondary">
                  {versionNumber !== null ? (
                    <div className="font-mono text-[11px] text-highlight">
                      v{versionNumber}
                    </div>
                  ) : null}
                  {alert.scheduled_for_utc ? (
                    <div className="font-mono text-[11px]">
                      {locale === "fr" ? "Planifiée UTC : " : "Scheduled UTC: "}
                      {new Date(alert.scheduled_for_utc).toISOString().replace(".000Z", "Z")}
                    </div>
                  ) : null}
                  {reason ? (
                    <div className="text-[11px] text-muted">{reason}</div>
                  ) : null}
                </div>
              </>
            );

            const baseClass = `block rounded-xl border border-border bg-surface-raised/80 p-3.5 transition ${
              isCancelled ? "opacity-75" : ""
            }`;

            if (alert.tender_id) {
              return (
                <Link
                  key={alert.id}
                  href={appHref("workspace", alert.tender_id)}
                  onClick={onClose}
                  className={`${baseClass} hover:border-highlight/50`}
                >
                  {cardContent}
                </Link>
              );
            }

            return (
              <div key={alert.id} className={baseClass}>
                {cardContent}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
