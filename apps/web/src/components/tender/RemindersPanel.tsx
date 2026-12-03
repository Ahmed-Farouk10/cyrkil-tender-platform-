"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Field, Input, Panel } from "@/components/ui";
import { getTenderReminders, saveTenderReminders } from "@/lib/bffClient";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { ScheduledReminder, TenderRemindersResponse } from "@/lib/types";

/** Comma-separated days: 1 to 5 distinct whole numbers, each 1 to 90. Null when invalid. */
export function parseLeadDays(text: string): number[] | null {
  const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 5 || !parts.every((part) => /^\d+$/.test(part))) return null;
  const days = parts.map(Number);
  if (days.some((day) => day < 1 || day > 90) || new Set(days).size !== days.length) return null;
  return days.sort((a, b) => b - a);
}

export function RemindersPanel({ tenderId, refreshKey }: { tenderId: string; refreshKey: number }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [data, setData] = useState<TenderRemindersResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await getTenderReminders(tenderId);
      setData(result);
      setDraft(result.lead_days.join(", "));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [tenderId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const save = async () => {
    const leadDays = parseLeadDays(draft);
    setInvalid(leadDays === null);
    setSaved(false);
    if (leadDays === null) return;
    setSaving(true);
    setError(null);
    try {
      const result = await saveTenderReminders(tenderId, leadDays, crypto.randomUUID());
      setData(result);
      setDraft(result.lead_days.join(", "));
      setSaved(true);
    } catch {
      setError(fr ? "Enregistrement impossible. Réessayez." : "Could not save the reminders. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const scheduledOf = (kind: ScheduledReminder["kind"]) =>
    (data?.scheduled ?? []).filter((reminder) => reminder.kind === kind);
  const groups: Array<{ kind: ScheduledReminder["kind"]; term: string }> = [
    { kind: "CLOSING", term: fr ? "Rappels avant la date limite de dépôt" : "Reminders before the closing deadline" },
    { kind: "ENQUIRY", term: fr ? "Rappels avant la date limite des questions" : "Reminders before the enquiry deadline" },
  ];

  return (
    <Panel
      data-testid="reminders-panel"
      title={fr ? "Rappels" : "Reminders"}
      description={
        fr
          ? "Rappels envoyés avant chaque date limite publiée par l'acheteur."
          : "Reminders sent before each deadline the buyer published."
      }
    >
      {!data ? (
        <p className="text-sm text-muted">
          {loadFailed
            ? fr
              ? "Impossible de charger les rappels."
              : "Could not load the reminders."
            : fr
              ? "Chargement…"
              : "Loading…"}
        </p>
      ) : (
        <div className="space-y-4">
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {groups.map((group) => {
              const reminders = scheduledOf(group.kind);
              return (
                <div key={group.kind} className="min-w-0" data-testid={`reminders-${group.kind.toLowerCase()}`}>
                  <dt className="text-xs text-muted">{group.term}</dt>
                  <dd className="mt-1 text-sm font-medium text-foreground tabular-nums [overflow-wrap:anywhere]">
                    {reminders.length === 0
                      ? fr
                        ? "Aucun rappel prévu"
                        : "None scheduled"
                      : reminders
                          .map((reminder) => formatReadableDate(reminder.scheduled_for_utc, { locale }))
                          .join(" · ")}
                  </dd>
                </div>
              );
            })}
          </dl>

          <div className="flex flex-wrap items-end gap-3">
            <Field
              label={fr ? "Jours avant chaque date limite" : "Days before each deadline"}
              hint={fr ? "1 à 5 valeurs entre 1 et 90, séparées par des virgules (ex. 7, 1)." : "1 to 5 values from 1 to 90, comma-separated (e.g. 7, 1)."}
              error={invalid ? (fr ? "Valeurs invalides." : "Invalid values.") : undefined}
              className="min-w-0 grow basis-64"
            >
              <Input
                data-testid="reminders-input"
                inputMode="numeric"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setInvalid(false);
                }}
              />
            </Field>
            <Button variant="secondary" data-testid="reminders-save" loading={saving} onClick={() => void save()}>
              {fr ? "Enregistrer les rappels" : "Save reminders"}
            </Button>
          </div>

          {error ? (
            <p role="alert" data-testid="reminders-error" className="text-sm font-medium text-critical">
              {error}
            </p>
          ) : null}
          {saved && !error ? (
            <p role="status" data-testid="reminders-saved" className="text-sm text-success">
              {fr ? "Rappels enregistrés." : "Reminders saved."}
            </p>
          ) : null}
        </div>
      )}
    </Panel>
  );
}
