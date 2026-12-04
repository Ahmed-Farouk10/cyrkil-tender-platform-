"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Field, Input, Panel, Select, StatusBadge } from "@/components/ui";
import {
  createRoutingRule,
  createSavedSearch,
  deleteRoutingRule,
  deleteSavedSearch,
  listRoutingRules,
  listSavedSearches,
  updateRoutingRule,
} from "@/lib/bffClient";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { SECTORS } from "@/lib/sectors";
import type { RoutingChannel, RoutingRule, SavedSearch, SavedSearchQuery } from "@/lib/types";

const KEY_PREFIX = "ROUTING_WEBHOOK_";
const KEY_PATTERN = /^ROUTING_WEBHOOK_[A-Z0-9_]{1,50}$/;
// Reasons the backend returns as codes; anything else is shown as a generic delivery error.
const KNOWN_REASONS = ["NOT_CONNECTED", "RULE_INACTIVE", "URL_HOST_NOT_ALLOWED", "RULE_REMOVED"];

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

function RuleRow({
  rule,
  busy,
  onToggle,
  onRemove,
}: {
  rule: RoutingRule;
  busy: boolean;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const { locale, t } = useI18n();
  const reason = (code: string) =>
    KNOWN_REASONS.includes(code) ? t(`routing.reason.${code}`) : t("routing.reason.other").replace("{code}", code);

  let last: string;
  if (rule.last_status === null) last = t("routing.lastNone");
  else if (rule.last_status === "DELIVERED")
    last = t("routing.lastDelivered").replace("{date}", formatReadableDate(rule.last_routed_at ?? rule.created_at, { locale }));
  else if (rule.last_status === "PENDING")
    last = rule.last_error ? t("routing.lastWaiting").replace("{reason}", reason(rule.last_error)) : t("routing.lastQueued");
  else last = t("routing.lastFailed").replace("{reason}", reason(rule.last_error ?? "UNKNOWN"));

  const connection =
    rule.connection === "CONNECTED" ? (
      <StatusBadge code="ROUTE_CONNECTED" label={t("routing.connected")} tone="success" />
    ) : rule.connection === "URL_HOST_NOT_ALLOWED" ? (
      <StatusBadge code="ROUTE_REFUSED" label={t("routing.hostRefused")} tone="critical" />
    ) : (
      <StatusBadge
        code="ROUTE_NOT_CONNECTED"
        label={t("routing.notConnected").replace("{key}", rule.webhook_env_key)}
        tone="neutral"
      />
    );

  return (
    <li className="flex flex-wrap items-start gap-3 py-3" data-testid="routing-rule-row">
      <div className="min-w-0 grow basis-64">
        <p className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{rule.label}</p>
        <p className="text-xs text-muted">
          {rule.channel === "TEAMS" ? t("routing.teams") : t("routing.slack")} · <span className="font-mono">{rule.webhook_env_key}</span>
          {rule.active ? "" : ` · ${t("routing.paused")}`}
        </p>
        <p className="text-xs text-muted tabular-nums">{last}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {connection}
        <Button variant="ghost" size="sm" loading={busy} onClick={onToggle}>
          {rule.active ? t("routing.pause") : t("routing.resume")}
        </Button>
        <Button variant="ghost" size="sm" loading={busy} onClick={onRemove}>
          {t("routing.remove")}
        </Button>
      </div>
    </li>
  );
}

/** Destinations for one saved search: a Slack or Teams webhook named by a Vercel setting, never its address. */
function RoutingSection({
  search,
  rules,
  onChanged,
}: {
  search: SavedSearch;
  rules: RoutingRule[];
  onChanged: () => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const fr = locale === "fr";
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<RoutingChannel>("SLACK");
  const [label, setLabel] = useState("");
  const [envKey, setEnvKey] = useState(KEY_PREFIX);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const failedText = fr ? "Opération impossible. Réessayez." : "That did not work. Try again.";
  const keyValid = KEY_PATTERN.test(envKey);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await createRoutingRule(search.id, { channel, label: label.trim(), webhook_env_key: envKey }, crypto.randomUUID());
      setLabel("");
      setEnvKey(KEY_PREFIX);
      await onChanged();
    } catch {
      setError(failedText);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (rule: RoutingRule) => {
    setBusyId(rule.id);
    setError(null);
    try {
      await updateRoutingRule(rule.id, { active: !rule.active }, crypto.randomUUID());
      await onChanged();
    } catch {
      setError(failedText);
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (rule: RoutingRule) => {
    setBusyId(rule.id);
    setError(null);
    try {
      await deleteRoutingRule(rule.id, crypto.randomUUID());
      await onChanged();
    } catch {
      setError(failedText);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mt-2 space-y-3">
      <Button variant="ghost" size="sm" data-testid="routing-open" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? t("routing.close") : t("routing.open")}
      </Button>
      {open ? (
        <div className="space-y-3 rounded-md border border-border p-3" data-testid="routing-section">
          <p className="text-sm font-medium text-foreground">{t("routing.title")}</p>
          {rules.length === 0 ? (
            <p className="text-sm text-muted" data-testid="routing-empty">
              {t("routing.none")}
            </p>
          ) : (
            <ul className="divide-y divide-border" data-testid="routing-rules-list">
              {rules.map((rule) => (
                <RuleRow
                  key={rule.id}
                  rule={rule}
                  busy={busyId === rule.id}
                  onToggle={() => void toggle(rule)}
                  onRemove={() => void remove(rule)}
                />
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t("routing.channel")} className="w-44">
              <Select
                data-testid="routing-channel"
                value={channel}
                onChange={(event) => setChannel(event.target.value as RoutingChannel)}
              >
                <option value="SLACK">{t("routing.slack")}</option>
                <option value="TEAMS">{t("routing.teams")}</option>
              </Select>
            </Field>
            <Field label={t("routing.label")} className="min-w-0 grow basis-48">
              <Input
                data-testid="routing-label"
                maxLength={80}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            </Field>
            <Field
              label={t("routing.key")}
              hint={t("routing.keyHint")}
              error={!keyValid && envKey.length > KEY_PREFIX.length ? t("routing.keyInvalid") : undefined}
              className="min-w-0 grow basis-64"
            >
              <Input
                data-testid="routing-key"
                className="font-mono"
                maxLength={64}
                value={envKey}
                onChange={(event) => setEnvKey(event.target.value.toUpperCase())}
              />
            </Field>
            <Button
              variant="secondary"
              data-testid="routing-save"
              loading={saving}
              disabled={label.trim() === "" || !keyValid}
              onClick={() => void save()}
            >
              {t("routing.save")}
            </Button>
          </div>
          {error ? (
            <p role="alert" data-testid="routing-error" className="text-sm font-medium text-critical">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Saved live-portal searches. Only open notices count as matches; the check runs with the tender refresh. */
export function SavedSearchesPanel({ current }: { current: SavedSearchQuery | null }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [items, setItems] = useState<SavedSearch[] | null>(null);
  const [rules, setRules] = useState<RoutingRule[]>([]);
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
    try {
      setRules((await listRoutingRules()).items);
    } catch {
      // Keep the rules already shown; a failed refresh must not hide the saved searches.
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
                  <div className="basis-full">
                    <RoutingSection
                      search={search}
                      rules={rules.filter((rule) => rule.saved_search_id === search.id)}
                      onChanged={load}
                    />
                  </div>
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
