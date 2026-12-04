"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { DataTable, EmptyState, Panel, Skeleton, type Column } from "@/components/ui";
import { listEarlySignals } from "@/lib/bffClient";
import type { EarlySignal } from "@/lib/earlySignals";
import { useI18n } from "@/lib/i18n";

/** World Bank projects being prepared or financed. Separate from tenders: never merged into the tender list. */
export function EarlySignalsPanel() {
  const { t } = useI18n();
  const [signals, setSignals] = useState<EarlySignal[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listEarlySignals()
      .then((res) => {
        if (!cancelled) setSignals(res.items);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const columns: Column<EarlySignal>[] = [
    {
      key: "project",
      header: t("market.signals.project"),
      cell: (s) => (
        <div className="min-w-0 space-y-1">
          <div className="font-medium text-foreground [overflow-wrap:anywhere]">{s.project}</div>
          <div className="font-mono text-xs text-muted">{s.id}</div>
        </div>
      ),
    },
    {
      key: "country",
      header: t("market.signals.country"),
      cell: (s) => <span className="text-sm text-secondary">{s.country ?? t("market.signals.statusMissing")}</span>,
    },
    {
      key: "amount",
      header: t("market.signals.amount"),
      numeric: true,
      cell: (s) => (
        <span className="tabular-nums text-sm text-secondary">{s.amount ?? t("market.signals.amountMissing")}</span>
      ),
    },
    {
      key: "status",
      header: t("market.signals.status"),
      cell: (s) => <span className="text-sm text-secondary">{s.status ?? t("market.signals.statusMissing")}</span>,
    },
    {
      key: "link",
      header: t("market.signals.link"),
      cell: (s) => (
        <a
          href={s.official_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline"
        >
          <span>{t("market.signals.link")}</span>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      ),
    },
  ];

  return (
    <div className="space-y-4" data-testid="early-signals-panel">
      <h2 className="text-base font-semibold text-foreground">{t("market.signals.heading")}</h2>
      <Panel flush title={t("market.signals.title")}>
        {failed ? (
          <div className="p-4 sm:p-6">
            <EmptyState tone="error" title={t("market.signals.error")} />
          </div>
        ) : signals === null ? (
          <div className="p-4 sm:p-6">
            <Skeleton lines={3} />
          </div>
        ) : (
          <DataTable
            caption={t("market.signals.title")}
            columns={columns}
            rows={signals}
            rowKey={(s) => s.id}
            empty={<EmptyState title={t("market.signals.empty")} />}
          />
        )}
      </Panel>
      <p className="text-xs text-muted" data-testid="early-signals-not-connected">
        {t("market.signals.notConnected")}
      </p>
    </div>
  );
}
