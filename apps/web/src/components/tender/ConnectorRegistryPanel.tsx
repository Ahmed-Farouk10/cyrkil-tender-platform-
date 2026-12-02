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
    <section className="glass-panel rounded-2xl p-5 space-y-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe2 className="h-5 w-5 text-highlight" aria-hidden="true" />
            <div>
              <h2 className="font-display text-lg font-semibold text-foreground">
                {t("sources.title")}
              </h2>
              <p className="text-xs text-muted">
                {locale === "fr"
                  ? "4 connecteurs officiels actifs en temps réel + couverture transparente des sources Phase 2."
                  : "4 live real-time official APIs active + transparent coverage for portals not yet connected."}
              </p>
            </div>
          </div>
          <span className="rounded-full border border-success/40 bg-success/10 px-3 py-1 font-mono text-[11px] font-semibold text-success">
            4 LIVE APIs · 2 PHASE 2
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {PORTALS.map((source) => {
            const isLive = source.status === "LIVE_API";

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
                        : "border-caution/35 bg-caution/10 text-caution"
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
      </div>

      {/* Country Coverage Explorer */}
      <div className="border-t border-border pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-semibold text-foreground">
              {locale === "fr"
                ? "Explorateur de Couverture par Pays (Cliquez pour ouvrir les appels d'offres)"
                : "Country Coverage Explorer (Click any country to load live tenders)"}
            </h3>
            <p className="text-xs text-muted">
              {locale === "fr"
                ? "Niveau de couverture, sources connectées en direct et portails locaux restant à connecter."
                : "Shows live coverage level, connected official portals, and domestic sources not yet connected."}
            </p>
          </div>
          <span className="font-mono text-[11px] text-muted">
            Checked: live on demand
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {COUNTRY_COVERAGE.map((c) => (
            <button
              key={c.code}
              type="button"
              onClick={() => onSelectCountry?.(c.code)}
              className="rounded-xl border border-border bg-surface/80 p-3 text-left text-xs transition hover:border-highlight/50 hover:bg-surface-raised"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display font-semibold text-foreground">
                  {c.code} · {c.name}
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 font-mono text-[9px] font-semibold ${
                    c.level === "HIGH"
                      ? "border-success/40 bg-success/10 text-success"
                      : c.level === "MULTILATERAL"
                        ? "border-highlight/40 bg-highlight/10 text-highlight"
                        : "border-caution/40 bg-caution/10 text-caution"
                  }`}
                >
                  {c.level}
                </span>
              </div>
              <div className="mt-1.5 text-[11px] text-secondary">
                Live: <span className="font-mono text-foreground">{c.connected}</span>
              </div>
              <div className="mt-0.5 text-[11px] text-muted">
                Pending: {c.missing}
              </div>
              <div className="mt-2 inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-highlight">
                <span>Open live tenders</span>
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </div>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
