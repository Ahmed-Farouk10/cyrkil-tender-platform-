"use client";

import { useEffect, useState } from "react";
import { Column, DataTable, EmptyState, Panel } from "@/components/ui";
import { getImportedAnalytics } from "@/lib/bffClient";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { ImportedAnalyticsResponse } from "@/lib/types";

const TOP_ITEMS = 10;

/** Scope line every figure of this panel sits under: what it counts, and over which dates and sources. */
function scopeLine(data: ImportedAnalyticsResponse, fr: boolean, locale: "en" | "fr"): string {
  const { scope } = data;
  const period =
    scope.from && scope.to
      ? `${formatReadableDate(scope.from, { locale, dateOnly: true })} – ${formatReadableDate(scope.to, { locale, dateOnly: true })}`
      : fr
        ? "dates non publiées"
        : "dates not published";
  const sources = scope.sources.length > 0 ? scope.sources.join(", ") : fr ? "aucune source" : "no source";
  return fr
    ? `Portée : ${scope.tender_count} appel(s) d'offres importé(s) et ${scope.award_count} attribution(s) officielle(s), ${period}. Sources : ${sources}.`
    : `Scope: ${scope.tender_count} imported tender(s) and ${scope.award_count} official award(s), ${period}. Sources: ${sources}.`;
}

export function ImportedAnalyticsPanel() {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [data, setData] = useState<ImportedAnalyticsResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    getImportedAnalytics()
      .then(setData)
      .catch(() => setFailed(true));
  }, []);

  if (failed) {
    return (
      <Panel data-testid="imported-analytics-panel" title={fr ? "Analyse des données importées" : "Imported data analysis"}>
        <p role="alert" className="text-sm text-critical">
          {fr ? "Impossible de charger l'analyse." : "Could not load the analysis."}
        </p>
      </Panel>
    );
  }
  if (!data) {
    return (
      <Panel data-testid="imported-analytics-panel" title={fr ? "Analyse des données importées" : "Imported data analysis"}>
        <p className="text-sm text-muted">{fr ? "Chargement…" : "Loading…"}</p>
      </Panel>
    );
  }

  const countryColumns: Column<ImportedAnalyticsResponse["demand_by_country"][number]>[] = [
    { key: "country", header: fr ? "Pays" : "Country", cell: (r) => r.country },
    { key: "tenders", header: fr ? "Appels d'offres" : "Tenders", cell: (r) => r.tender_count, numeric: true },
  ];
  const quantityColumns: Column<ImportedAnalyticsResponse["quantity_ranges"][number]>[] = [
    { key: "item", header: fr ? "Article" : "Item", cell: (r) => r.item },
    { key: "unit", header: fr ? "Unité" : "Unit", cell: (r) => r.unit },
    { key: "min", header: "Min", cell: (r) => r.minimum, numeric: true },
    { key: "median", header: fr ? "Médiane" : "Median", cell: (r) => r.median, numeric: true },
    { key: "max", header: "Max", cell: (r) => r.maximum, numeric: true },
    { key: "n", header: fr ? "Échantillon" : "Sample", cell: (r) => r.sample_size, numeric: true },
  ];
  const balanceColumns: Column<ImportedAnalyticsResponse["requested_vs_awarded"][number]>[] = [
    { key: "unit", header: fr ? "Unité" : "Unit", cell: (r) => r.unit },
    { key: "requested", header: fr ? "Demandé (appels d'offres)" : "Requested (tenders)", cell: (r) => r.requested_total, numeric: true },
    { key: "awarded", header: fr ? "Attribué (officiel)" : "Awarded (official)", cell: (r) => r.awarded_total, numeric: true },
  ];
  const competitorColumns: Column<ImportedAnalyticsResponse["competitors"][number]>[] = [
    { key: "winner", header: fr ? "Attributaire" : "Winner", cell: (r) => r.winner },
    { key: "awards", header: fr ? "Attributions" : "Awards", cell: (r) => r.award_count, numeric: true },
    {
      key: "value",
      header: fr ? "Valeur par devise" : "Value by currency",
      cell: (r) =>
        Object.entries(r.awarded_value_by_currency)
          .map(([cur, amount]) => `${cur} ${amount}`)
          .join(" · ") || (fr ? "Non publiée" : "Not published"),
    },
  ];

  return (
    <Panel
      data-testid="imported-analytics-panel"
      title={fr ? "Analyse des données importées" : "Imported data analysis"}
      description={scopeLine(data, fr, locale)}
    >
      <div className="space-y-6">
        <section aria-label={fr ? "Demande par pays" : "Demand by country"} data-testid="imported-demand-country">
          <DataTable
            caption={fr ? "Demande par pays" : "Demand by country"}
            columns={countryColumns}
            rows={data.demand_by_country}
            rowKey={(r) => r.country}
            empty={<EmptyState title={fr ? "Aucun appel d'offres importé" : "No imported tenders yet"} />}
          />
          <p className="mt-2 text-xs text-muted">
            {fr
              ? `${data.undated_tender_count} appel(s) d'offres sans date limite publiée, exclus des mois.`
              : `${data.undated_tender_count} tender(s) without a published closing date, left out of the months.`}
          </p>
        </section>
        <section aria-label={fr ? "Fourchettes de quantités" : "Quantity ranges"} data-testid="imported-quantity-ranges">
          <DataTable
            caption={fr ? "Fourchettes de quantités publiées" : "Published quantity ranges"}
            columns={quantityColumns}
            rows={data.quantity_ranges.slice(0, TOP_ITEMS)}
            rowKey={(r) => `${r.item}|${r.unit}`}
            empty={<EmptyState title={fr ? "Aucune quantité publiée" : "No published quantities"} />}
          />
        </section>
        <section aria-label={fr ? "Demandé et attribué" : "Requested and awarded"} data-testid="imported-requested-awarded">
          <DataTable
            caption={fr ? "Demandé et attribué par unité" : "Requested and awarded per unit"}
            columns={balanceColumns}
            rows={data.requested_vs_awarded}
            rowKey={(r) => r.unit}
            empty={<EmptyState title={fr ? "Aucune quantité" : "No quantities"} />}
          />
        </section>
        <section aria-label={fr ? "Concurrents" : "Competitors"} data-testid="imported-competitors">
          <DataTable
            caption={fr ? "Attributaires passés" : "Past winners"}
            columns={competitorColumns}
            rows={data.competitors}
            rowKey={(r) => r.winner}
            empty={<EmptyState title={fr ? "Aucune attribution officielle" : "No official awards"} />}
          />
        </section>
      </div>
    </Panel>
  );
}
