"use client";

import { Globe2, PlugZap } from "lucide-react";
import { SOURCE_COVERAGE } from "@/lib/demoConfig";
import { useI18n } from "@/lib/i18n";

export function ConnectorRegistryPanel() {
  const { locale, t } = useI18n();

  return (
    <section className="glass-panel rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe2 className="h-5 w-5 text-highlight" aria-hidden="true" />
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">
              {t("sources.title")}
            </h2>
            <p className="text-xs text-muted">
              {locale === "fr"
                ? "Registre des connecteurs officiels et méthodes d'accès autorisées."
                : "Official procurement portal connectors and permitted ingestion protocols."}
            </p>
          </div>
        </div>
        <span className="rounded-full border border-border bg-surface-raised px-3 py-1 font-mono text-[11px] text-secondary">
          6 {locale === "fr" ? "portails configurés" : "portals registered"}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {SOURCE_COVERAGE.map((source) => {
          const isLive = source.status === "LIVE_SEED";
          const isReady = source.status === "CONNECTOR_READY";

          return (
            <div
              key={source.id}
              className="rounded-xl border border-border bg-surface-raised/70 p-4 transition hover:border-highlight/40"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-display text-sm font-semibold text-foreground">
                    {source.name}
                  </div>
                  <div className="text-[11px] text-muted">{source.region}</div>
                </div>
                <span
                  className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                    isLive
                      ? "border-success/40 bg-success/10 text-success"
                      : isReady
                        ? "border-highlight/40 bg-highlight/10 text-highlight"
                        : "border-border bg-surface text-secondary"
                  }`}
                >
                  {source.status}
                </span>
              </div>

              <div className="mt-3 flex items-center gap-1.5 font-mono text-[11px] text-secondary">
                <PlugZap className="h-3.5 w-3.5 text-highlight" aria-hidden="true" />
                <span>{source.protocol}</span>
              </div>

              <p className="mt-2 text-xs leading-relaxed text-muted">{source.note}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
