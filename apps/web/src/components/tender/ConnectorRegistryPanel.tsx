"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Panel, StatusBadge, buttonClass } from "@/components/ui";
import { getSourceStatus, type SourceStatusItem } from "@/lib/bffClient";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { SOURCES } from "@/lib/sourceRegistry";
import { relativeTime } from "./lifecycle";

/** Connected official sources with their last successful read, computed from the registry and core-api. */
export function ConnectorRegistryPanel() {
  const { locale, t } = useI18n();
  const fr = locale === "fr";
  const [status, setStatus] = useState<SourceStatusItem[]>([]);
  useEffect(() => {
    getSourceStatus()
      .then((r) => setStatus(r.items))
      .catch(() => setStatus([]));
  }, []);

  const connected = SOURCES.filter((s) => s.portal);
  const notConnected = SOURCES.length - connected.length;
  return (
    <Panel flush>
      <details className="group" data-testid="sources-coverage">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 sm:px-6">
          <span className="text-base font-semibold text-foreground">{t("sources.title")}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted group-open:rotate-180" aria-hidden="true" />
        </summary>
        <ul className="divide-y divide-border border-t border-border">
          {connected.map((source) => {
            const last = status.find((s) => s.source_id === source.id)?.last_success_at;
            return (
              <li key={source.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 sm:px-6">
                <p className="text-sm font-medium text-foreground">{source.name}</p>
                <span className="flex items-center gap-2 text-xs tabular-nums text-muted">
                  {last ? `${relativeTime(last, locale)} · ${formatReadableDate(last, { locale })}` : fr ? "Aucune lecture enregistrée" : "No fetch recorded yet"}
                  <StatusBadge code="SOURCE_CONNECTED" label={fr ? "Connectée" : "Connected"} tone="success" />
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 sm:px-6">
          <p className="text-sm text-secondary">
            {fr
              ? `${notConnected} autres sources sont recensées mais pas encore connectées.`
              : `${notConnected} more sources are listed but not connected yet.`}
          </p>
          <Link href="/?view=countries" className={buttonClass("secondary", "sm")} data-testid="coverage-by-country-link">
            {fr ? "Couverture par pays" : "Coverage by country"}
          </Link>
        </div>
      </details>
    </Panel>
  );
}
