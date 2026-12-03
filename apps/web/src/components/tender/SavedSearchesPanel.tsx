"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Field, Input, Panel } from "@/components/ui";
import { createSavedSearch, deleteSavedSearch, listSavedSearches } from "@/lib/bffClient";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { SECTORS } from "@/lib/sectors";
import type { SavedSearch, SavedSearchQuery } from "@/lib/types";

function describeQuery(query: SavedSearchQuery, fr: boolean): string {
  const countries = query.countries.length > 0 ? query.countries.join(", ") : fr ? "Tous les pays" : "All countries";
  const sector = query.sector ? (SECTORS.find((s) => s.id === query.sector)?.[fr ? "fr" : "en"] ?? query.sector) : null;
  return [query.q, countries, sector].filter(Boolean).join(" · ");
}

function matchText(count: number | null, fr: boolean): string {
  if (count === null) return fr ? "Pas encore vérifiée" : "Not checked yet";
  if (fr) return `${count} publication${count === 1 ? "" : "s"} ouverte${count === 1 ? "" : "s"}`;
  return `${count} open notice${count === 1 ? "" : "s"}`;
}

/** Saved live-portal searches. Only open notices count as matches; the check runs with the tender refresh. */
export function SavedSearchesPanel({ current }: { current: SavedSearchQuery | null }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [items, setItems] = useState<SavedSearch[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const failedText = fr ? "Opération impossible. Réessayez." : "That did not work. Try again.";

  const load = useCallback(async () => {
    try {
      const res = await listSavedSearches();
      setItems(res.items);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!current || name.trim() === "") return;
    setSaving(true);
    setError(null);
    try {
      await createSavedSearch(name.trim(), current, crypto.randomUUID());
      setName("");
      setNaming(false);
      await load();
    } catch {
      setError(failedText);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (savedSearchId: string) => {
    setBusyId(savedSearchId);
    setError(null);
    try {
      await deleteSavedSearch(savedSearchId, crypto.randomUUID());
      await load();
    } catch {
      setError(failedText);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Panel
      data-testid="saved-searches-panel"
      title={fr ? "Recherches enregistrées" : "Saved searches"}
      description={
        fr
          ? "Vérifiées à chaque passage sur les sources officielles. Seules les publications encore ouvertes comptent."
          : "Checked on each pass over the official sources. Only notices still open count."
      }
    >
      <div className="space-y-4">
        {current ? (
          naming ? (
            <div className="flex flex-wrap items-end gap-3">
              <Field label={fr ? "Nom de la recherche" : "Search name"} className="min-w-0 grow basis-64">
                <Input
                  data-testid="saved-search-name"
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </Field>
              <Button
                variant="secondary"
                data-testid="saved-search-save"
                loading={saving}
                disabled={name.trim() === ""}
                onClick={() => void save()}
              >
                {fr ? "Enregistrer" : "Save"}
              </Button>
              <Button variant="ghost" onClick={() => setNaming(false)}>
                {fr ? "Annuler" : "Cancel"}
              </Button>
            </div>
          ) : (
            <Button variant="secondary" data-testid="saved-search-open" onClick={() => setNaming(true)}>
              {fr ? "Enregistrer cette recherche" : "Save this search"}
            </Button>
          )
        ) : null}

        {items === null ? (
          <p className="text-sm text-muted">
            {loadFailed ? (fr ? "Impossible de charger les recherches." : "Could not load the saved searches.") : fr ? "Chargement…" : "Loading…"}
          </p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted" data-testid="saved-searches-empty">
            {fr ? "Aucune recherche enregistrée." : "No saved searches yet."}
          </p>
        ) : (
          <ul className="divide-y divide-border" data-testid="saved-searches-list">
            {items.map((search) => (
              <li key={search.id} data-testid="saved-search-row" className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 grow basis-64">
                  <p className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{search.name}</p>
                  <p className="text-xs text-muted [overflow-wrap:anywhere]">{describeQuery(search.query, fr)}</p>
                  <p className="text-xs text-muted tabular-nums">
                    {search.last_run_at
                      ? `${fr ? "Dernière vérification" : "Last checked"} ${formatReadableDate(search.last_run_at, { locale })} · ${matchText(search.last_match_count, fr)}`
                      : fr
                        ? "Pas encore vérifiée"
                        : "Not checked yet"}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="saved-search-delete"
                  loading={busyId === search.id}
                  onClick={() => void remove(search.id)}
                >
                  {fr ? "Supprimer" : "Delete"}
                </Button>
              </li>
            ))}
          </ul>
        )}

        {error ? (
          <p role="alert" data-testid="saved-search-error" className="text-sm font-medium text-critical">
            {error}
          </p>
        ) : null}
      </div>
    </Panel>
  );
}
