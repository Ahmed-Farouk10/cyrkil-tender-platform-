"use client";

import { ChevronDown } from "lucide-react";
import { DataTable, Panel, type Column } from "@/components/ui";
import { useI18n } from "@/lib/i18n";
import type { Locale } from "@/lib/types";

type Text = Record<Locale, string>;

const SOURCES: Array<{ name: Text; covers: Text; connected: boolean }> = [
  {
    name: { en: "TED (EU)", fr: "TED (UE)" },
    covers: { en: "EU and EEA notices above the EU thresholds", fr: "Avis UE et EEE au-dessus des seuils européens" },
    connected: true,
  },
  {
    name: { en: "BOAMP (France)", fr: "BOAMP (France)" },
    covers: { en: "French national and local notices", fr: "Avis nationaux et locaux français" },
    connected: true,
  },
  {
    name: { en: "World Bank", fr: "Banque mondiale" },
    covers: { en: "Projects the World Bank finances", fr: "Projets financés par la Banque mondiale" },
    connected: true,
  },
  {
    name: { en: "SAM.gov (United States)", fr: "SAM.gov (États-Unis)" },
    covers: { en: "US federal opportunities", fr: "Opportunités fédérales américaines" },
    connected: true,
  },
  {
    name: { en: "UN agencies and development banks", fr: "Agences de l'ONU et banques de développement" },
    covers: { en: "UNGM, AfDB, IsDB", fr: "UNGM, BAD, BIsD" },
    connected: false,
  },
  {
    name: { en: "National utilities and private buyers", fr: "Services publics nationaux et acheteurs privés" },
    covers: { en: "Etimad, state utilities, private requests for quotes", fr: "Etimad, entreprises publiques, demandes de devis privées" },
    connected: false,
  },
];

const LEVELS = {
  HIGH: { en: "Main official portals", fr: "Principaux portails officiels" },
  MULTILATERAL: { en: "World Bank projects only", fr: "Projets Banque mondiale seulement" },
  PLANNED: { en: "Very limited", fr: "Très limitée" },
} satisfies Record<string, Text>;

interface Country {
  code: string;
  level: keyof typeof LEVELS;
  searched: string;
  missing: string;
}

const COUNTRIES: Country[] = [
  { code: "FR", level: "HIGH", searched: "TED, BOAMP", missing: "SNCF, EDF" },
  { code: "DE", level: "HIGH", searched: "TED", missing: "Bund.de" },
  { code: "ES", level: "HIGH", searched: "TED", missing: "PLACE" },
  { code: "IT", level: "HIGH", searched: "TED", missing: "ANAC" },
  { code: "US", level: "HIGH", searched: "SAM.gov", missing: "State and local portals" },
  { code: "EG", level: "MULTILATERAL", searched: "World Bank", missing: "e-Tenders Egypt, utilities" },
  { code: "MA", level: "MULTILATERAL", searched: "World Bank", missing: "MarchesPublics.gov.ma" },
  { code: "KE", level: "MULTILATERAL", searched: "World Bank", missing: "PPIP, KPLC" },
  { code: "NG", level: "MULTILATERAL", searched: "World Bank", missing: "NOCOPO" },
  { code: "IN", level: "MULTILATERAL", searched: "World Bank", missing: "CPPP, GeM" },
  { code: "BR", level: "MULTILATERAL", searched: "World Bank", missing: "PNCP, Compras.gov.br" },
  { code: "SA", level: "PLANNED", searched: "World Bank", missing: "Etimad, Aramco, SEC" },
];

export function ConnectorRegistryPanel({ onSelectCountry }: { onSelectCountry: (countryCode: string) => void }) {
  const { locale, t } = useI18n();
  const fr = locale === "fr";
  const regions = new Intl.DisplayNames([locale], { type: "region" });

  const columns: Column<Country>[] = [
    { key: "country", header: fr ? "Pays" : "Country", cell: (c) => <span className="font-medium text-foreground">{regions.of(c.code)}</span> },
    { key: "level", header: fr ? "Couverture" : "Coverage", cell: (c) => LEVELS[c.level][locale] },
    { key: "searched", header: fr ? "Interrogé" : "Searched", cell: (c) => c.searched },
    { key: "missing", header: fr ? "Pas encore connecté" : "Not yet connected", cell: (c) => <span className="text-muted">{c.missing}</span> },
  ];

  return (
    <Panel flush>
      <details className="group" data-testid="sources-coverage">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 sm:px-6">
          <span className="text-base font-semibold text-foreground">{t("sources.title")}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted group-open:rotate-180" aria-hidden="true" />
        </summary>
        <ul className="divide-y divide-border border-t border-border">
          {SOURCES.map((source) => (
            <li key={source.name.en} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 sm:px-6">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{source.name[locale]}</p>
                <p className="text-xs text-muted">{source.covers[locale]}</p>
              </div>
              <span className={source.connected ? "text-xs font-medium text-foreground" : "text-xs text-muted"}>
                {source.connected ? (fr ? "Interrogé" : "Searched") : fr ? "Pas encore connecté" : "Not yet connected"}
              </span>
            </li>
          ))}
        </ul>
        <p className="border-t border-border px-4 py-3 text-sm text-secondary sm:px-6">
          {fr ? "Choisissez un pays pour y lancer la recherche." : "Choose a country to search it."}
        </p>
        <div className="border-t border-border">
          <DataTable
            caption={fr ? "Couverture par pays" : "Coverage by country"}
            columns={columns}
            rows={COUNTRIES}
            rowKey={(c) => c.code}
            onRowClick={(c) => onSelectCountry(c.code)}
          />
        </div>
      </details>
    </Panel>
  );
}
