"use client";

import { useState } from "react";
import { useTenderSuppliers } from "@/components/sourcing/useTenderSuppliers";
import { Button, EmptyState, Panel } from "@/components/ui";
import { getConsortiumCoverage } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { ConsortiumCoverageResponse } from "@/lib/types";

/** The API accepts 1 to 10 partners per check. */
const MAX_PARTNERS = 10;

/** Which items a chosen group of partners can supply with every required certificate. */
export function ConsortiumCoveragePanel({ tenderId }: { tenderId: string }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const suppliers = useTenderSuppliers(tenderId);
  const [selected, setSelected] = useState<string[]>([]);
  const [coverage, setCoverage] = useState<ConsortiumCoverageResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (supplierId: string) => {
    setCoverage(null);
    setSelected((current) => {
      if (current.includes(supplierId)) return current.filter((id) => id !== supplierId);
      return current.length < MAX_PARTNERS ? [...current, supplierId] : current;
    });
  };

  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      setCoverage(await getConsortiumCoverage(tenderId, selected));
    } catch {
      setError(fr ? "Vérification impossible. Réessayez." : "Could not check coverage. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      data-testid="consortium-coverage-panel"
      title={fr ? "Couverture du consortium" : "Consortium coverage"}
      description={
        fr
          ? "Choisissez les partenaires. Un article n'est couvert que si un partenaire fournit tous les certificats requis."
          : "Choose partners. An item is covered only when one partner holds every certificate it requires."
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label={fr ? "Partenaires" : "Partners"}>
          {suppliers.map((s) => (
            <Button
              key={s.id}
              size="sm"
              variant={selected.includes(s.id) ? "primary" : "secondary"}
              aria-pressed={selected.includes(s.id)}
              onClick={() => toggle(s.id)}
            >
              {s.name}
            </Button>
          ))}
        </div>

        <Button
          variant="secondary"
          disabled={selected.length === 0}
          loading={busy}
          onClick={() => void check()}
        >
          {fr ? "Vérifier la couverture" : "Check coverage"}
        </Button>

        {error ? (
          <p role="alert" className="text-sm font-medium text-critical">
            {error}
          </p>
        ) : null}

        {coverage ? (
          <div className="space-y-3" data-testid="consortium-coverage-result">
            <p className="text-sm font-medium">
              {coverage.missing_count === 0
                ? fr
                  ? "Tous les articles sont couverts."
                  : "Every item is covered."
                : fr
                  ? `${coverage.missing_count} article(s) sans couverture.`
                  : `${coverage.missing_count} item(s) not covered.`}
            </p>
            {coverage.requirements.length === 0 ? (
              <EmptyState
                title={fr ? "Aucune exigence" : "No requirements"}
                description={fr ? "Cet appel d'offres ne liste pas d'article à couvrir." : "This tender lists no items to cover."}
              />
            ) : (
              <ul className="divide-y divide-border text-sm">
                {coverage.requirements.map((row) => (
                  <li key={row.item} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                    <span className="font-mono text-xs">{row.item}</span>
                    <span className={row.missing ? "font-medium text-critical" : "text-foreground"}>
                      {row.missing
                        ? fr
                          ? "Non couvert"
                          : "Not covered"
                        : row.covered_by.join(", ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
