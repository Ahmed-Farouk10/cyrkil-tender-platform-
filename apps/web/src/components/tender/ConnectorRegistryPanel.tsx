"use client";

import { ArrowRight, Globe2, PlugZap } from "lucide-react";
import { useI18n } from "@/lib/i18n";

interface ConnectorRegistryPanelProps {
  onSelectCountry?: (countryCode: string) => void;
}

const PORTALS = [
  {
    id: "ted",
    name: "TED (EU)",
    region: "27 EU Member States + EEA",
    protocol: "eForms REST API v3",
    status: "LIVE_API",
    note: "Real-time active notices, CPV, deadlines & award decisions",
  },
  {
    id: "boamp",
    name: "BOAMP (France)",
    region: "France",
    protocol: "OpenDataSoft API v2.1",
    status: "LIVE_API",
    note: "French national & municipal procurement notices",
  },
  {
    id: "worldbank",
    name: "World Bank",
    region: "100+ Partner Countries",
    protocol: "Procurement Notices REST v2",
    status: "LIVE_API",
    note: "IBRD / IDA financed infrastructure, water, energy & works",
  },
  {
    id: "samgov",
    name: "SAM.gov",
    region: "United States",
    protocol: "Federal Contract Opportunities API",
    status: "LIVE_API",
    note: "Active U.S. federal solicitations & NAICS opportunities",
  },
  {
    id: "ungm",
    name: "UNGM & Dev Banks",
    region: "UN Agencies / AfDB / IsDB",
    protocol: "Partner Feed / XML",
    status: "NOT_YET_CONNECTED",
    note: "Phase 2 adapter: UN agencies & regional development banks",
  },
  {
    id: "national",
    name: "Etimad, National Utilities & Private RFQs",
    region: "KSA / Oil & Gas / Rail / Private",
    protocol: "Authenticated Portal / Self-Serve",
    status: "NOT_YET_CONNECTED",
    note: "Phase 2: Etimad, state utilities (EDF/SEC/Sonatrach) & private buyer RFQs",
  },
];

const COUNTRY_COVERAGE = [
  { code: "FR", name: "France", level: "HIGH", connected: "EU TED · BOAMP FR", missing: "SNCF/EDF private portals" },
  { code: "DE", name: "Germany", level: "HIGH", connected: "EU TED", missing: "Bund.de regional sub-threshold" },
  { code: "ES", name: "Spain", level: "HIGH", connected: "EU TED", missing: "PLACE domestic sub-threshold" },
  { code: "IT", name: "Italy", level: "HIGH", connected: "EU TED", missing: "ANAC domestic below-threshold" },
  { code: "US", name: "United States", level: "HIGH", connected: "SAM.gov", missing: "State/local procurement portals" },
  { code: "EG", name: "Egypt", level: "MULTILATERAL", connected: "World Bank", missing: "e-Tenders Egypt · Nat. Utilities" },
  { code: "MA", name: "Morocco", level: "MULTILATERAL", connected: "World Bank", missing: "MarchesPublics.gov.ma" },
  { code: "KE", name: "Kenya", level: "MULTILATERAL", connected: "World Bank", missing: "PPIP Kenya · KPLC" },
  { code: "NG", name: "Nigeria", level: "MULTILATERAL", connected: "World Bank", missing: "BPP NOCOPO" },
  { code: "IN", name: "India", level: "MULTILATERAL", connected: "World Bank", missing: "CPPP eProcurement · GeM" },
  { code: "BR", name: "Brazil", level: "MULTILATERAL", connected: "World Bank", missing: "PNCP / Compras.gov.br" },
  { code: "SA", name: "Saudi Arabia", level: "PLANNED", connected: "World Bank (limited)", missing: "Etimad · Aramco / SEC" },
];

export function ConnectorRegistryPanel({
  onSelectCountry,
}: ConnectorRegistryPanelProps) {
  const { locale, t } = useI18n();

  return (
    <section className="glass-panel rounded-xl p-5 sm:p-6 space-y-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Globe2 className="h-4 w-4 text-primary" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base font-semibold text-foreground">
                {t("sources.title")}
              </h2>
              <p className="text-xs text-muted">
                {locale === "fr"
                  ? "4 connecteurs officiels actifs en temps réel + couverture transparente des sources Phase 2."
                  : "4 live real-time official APIs active + transparent coverage for portals not yet connected."}
              </p>
            </div>
          </div>
          <span className="rounded-md border border-border bg-surface-raised px-2.5 py-1 font-mono text-[11px] font-medium text-secondary">
            4 Live APIs · 2 Phase 2
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {PORTALS.map((source) => {
            const isLive = source.status === "LIVE_API";

            return (
              <div
                key={source.id}
                className="rounded-lg border border-border bg-surface-raised/60 p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-display text-sm font-semibold text-foreground">
                      {source.name}
                    </div>
                    <div className="text-[11px] text-muted">{source.region}</div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 font-mono text-[11px] font-medium ${
                      isLive ? "text-success" : "text-caution"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isLive ? "bg-success" : "bg-caution"
                      }`}
                      aria-hidden="true"
                    />
                    {isLive ? "Live API" : "Phase 2"}
                  </span>
                </div>

                <div className="mt-2.5 flex items-center gap-1.5 font-mono text-[11px] text-secondary">
                  <PlugZap className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                  <span>{source.protocol}</span>
                </div>

                <p className="mt-1.5 text-xs leading-relaxed text-muted">{source.note}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Country Coverage Explorer Table */}
      <div className="border-t border-border pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-foreground">
              {locale === "fr"
                ? "Explorateur de Couverture par Pays"
                : "Country Coverage Directory"}
            </h3>
            <p className="text-xs text-muted">
              {locale === "fr"
                ? "Cliquez sur un pays pour charger ses appels d'offres en direct."
                : "Click any row to filter live tenders by country."}
            </p>
          </div>
          <span className="font-mono text-[11px] text-muted">
            Checked: live on demand
          </span>
        </div>

        <div className="mt-3 overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="border-b border-border bg-surface-raised font-mono text-[10px] font-semibold tracking-wider text-muted uppercase">
              <tr>
                <th className="px-3.5 py-2.5">{locale === "fr" ? "Pays" : "Country"}</th>
                <th className="px-3.5 py-2.5">{locale === "fr" ? "Couverture" : "Coverage"}</th>
                <th className="px-3.5 py-2.5">{locale === "fr" ? "Portails Actifs" : "Live Portals"}</th>
                <th className="px-3.5 py-2.5">{locale === "fr" ? "À Connecter" : "Not Yet Connected"}</th>
                <th className="px-3.5 py-2.5 text-right">{locale === "fr" ? "Action" : "Action"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {COUNTRY_COVERAGE.map((c) => (
                <tr
                  key={c.code}
                  onClick={() => onSelectCountry?.(c.code)}
                  className="cursor-pointer transition-colors hover:bg-surface-raised/70"
                >
                  <td className="px-3.5 py-2.5 font-medium text-foreground">
                    <span className="mr-2 font-mono text-[11px] text-muted">{c.code}</span>
                    {c.name}
                  </td>
                  <td className="px-3.5 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold ${
                        c.level === "HIGH"
                          ? "text-success"
                          : c.level === "MULTILATERAL"
                            ? "text-primary"
                            : "text-caution"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          c.level === "HIGH"
                            ? "bg-success"
                            : c.level === "MULTILATERAL"
                              ? "bg-primary"
                              : "bg-caution"
                        }`}
                        aria-hidden="true"
                      />
                      {c.level}
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 font-mono text-[11px] text-secondary">
                    {c.connected}
                  </td>
                  <td className="px-3.5 py-2.5 text-muted">{c.missing}</td>
                  <td className="px-3.5 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectCountry?.(c.code);
                      }}
                      className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-primary hover:underline"
                    >
                      <span>{locale === "fr" ? "Ouvrir" : "Open"}</span>
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
