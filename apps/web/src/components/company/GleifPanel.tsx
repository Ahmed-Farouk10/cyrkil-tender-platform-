"use client";

import { useState, type FormEvent } from "react";
import { companyErrorText } from "@/components/company/companyErrors";
import { Button, Field, Input, Panel, Select } from "@/components/ui";
import { importGleif, searchGleif } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { GleifSearchItem, OrganisationKind } from "@/lib/types";

const MIN_QUERY = 3;

/** Finds a company in GLEIF, the official LEI register, and imports its record as verified facts. */
export function GleifPanel({ onImported }: { onImported: (organisationId: string) => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Extract<OrganisationKind, "OWN" | "COMPETITOR">>("COMPETITOR");
  const [results, setResults] = useState<GleifSearchItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (trimmed.length < MIN_QUERY) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const found = await searchGleif(trimmed);
      setResults(found.items);
    } catch (err) {
      setResults(null);
      setError(companyErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const importRecord = async (lei: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const dossier = await importGleif({ lei, kind, organisation_id: null }, crypto.randomUUID());
      setMessage(t("company.gleif.imported"));
      onImported(dossier.id);
    } catch (err) {
      setError(companyErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={t("company.gleif.title")} description={t("company.gleif.hint")} data-testid="gleif-panel">
      <div className="space-y-4">
        <form onSubmit={(event) => void search(event)} className="flex flex-wrap items-end gap-3">
          <Field label={t("company.gleif.query")} className="min-w-0 flex-1">
            <Input value={query} maxLength={120} onChange={(event) => setQuery(event.target.value)} data-testid="gleif-query" />
          </Field>
          <Button type="submit" variant="secondary" disabled={busy || query.trim().length < MIN_QUERY} data-testid="gleif-search">
            {t("company.gleif.search")}
          </Button>
        </form>
        <Field label={t("company.gleif.importAs")}>
          <Select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)} data-testid="gleif-kind">
            <option value="COMPETITOR">{t("company.kind.COMPETITOR")}</option>
            <option value="OWN">{t("company.kind.OWN")}</option>
          </Select>
        </Field>
        {error ? (
          <p role="alert" className="text-sm font-medium text-critical">
            {error}
          </p>
        ) : null}
        {message ? <p className="text-sm font-medium text-success">{message}</p> : null}
        {results !== null && results.length === 0 ? <p className="text-sm text-muted">{t("company.gleif.none")}</p> : null}
        {results && results.length > 0 ? (
          <ul className="divide-y divide-border rounded-md border border-border">
            {results.map((item) => (
              <li key={item.lei} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium text-foreground">{item.name}</p>
                  <p className="font-mono text-xs text-muted">{item.lei}</p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void importRecord(item.lei)}
                  data-testid={`gleif-import-${item.lei}`}
                >
                  {t("company.gleif.import")}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-xs text-muted">{t("company.gleif.notConnected")}</p>
      </div>
    </Panel>
  );
}
