"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Dialog, Field, Select, StatusBadge, Textarea, type StatusTone } from "@/components/ui";
import {
  BffHttpError, getActiveActor, getSanctionsScreening, reviewSanctionsScreening, screenSanctionsSubject,
  type SanctionsDecision, type SanctionsResult, type SanctionsSubject,
} from "@/lib/bffClient";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

const tones: Record<string, StatusTone> = {
  CLEARED: "success", CLEAR: "success", POSSIBLE_MATCH: "caution",
  CONFIRMED_MATCH: "critical", BLOCKED: "critical", FLAGGED: "caution",
  NEEDS_REVIEW: "caution", NO_MATCH_FOUND: "neutral",
};

export function SanctionsScreening({
  subject, id, name, legacyStatus, onChanged,
}: {
  subject: SanctionsSubject;
  id: string;
  name: string;
  legacyStatus?: string;
  onChanged?: () => void;
}) {
  const { locale, t } = useI18n();
  const [result, setResult] = useState<SanctionsResult | null>(null);
  const [open, setOpen] = useState(false);
  const [canReview, setCanReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [decision, setDecision] = useState<SanctionsDecision | "">("");
  const request = useRef<{ input: string; key: string } | null>(null);
  const changed = useRef(false);
  const mutation = useRef(0);

  useEffect(() => {
    let active = true;
    const started = mutation.current;
    getSanctionsScreening(subject, id)
      .then((latest) => { if (active && started === mutation.current) setResult(latest); })
      .catch(() => { if (active && started === mutation.current) setError("sanctions.loadFailed"); });
    return () => { active = false; };
  }, [subject, id]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    getActiveActor()
      .then(({ role }) => { if (active) setCanReview(role === "AUTHORIZED_SIGNATORY" || role === "ADMIN"); })
      .catch(() => { if (active) setCanReview(false); });
    return () => { active = false; };
  }, [open]);

  async function save(review?: { screening_id: string; decision: SanctionsDecision; note: string }) {
    mutation.current += 1;
    setBusy(true);
    setError(null);
    const input = JSON.stringify(review ?? null);
    if (request.current?.input !== input) request.current = { input, key: crypto.randomUUID() };
    const key = request.current.key;
    try {
      setResult(await (review
        ? reviewSanctionsScreening(subject, id, key, review)
        : screenSanctionsSubject(subject, id, key)));
      changed.current = true;
      request.current = null;
      setNote("");
      setDecision("");
    } catch (err) {
      const code = err instanceof BffHttpError ? err.message : "";
      if (code === "SANCTIONS_REVIEW_OUTDATED") {
        setError("sanctions.outdated");
        setResult(await getSanctionsScreening(subject, id).catch(() => null));
      } else {
        setError(code === "SANCTIONS_NAME_REQUIRED" ? "sanctions.nameRequired" : "sanctions.saveFailed");
      }
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (busy) return;
    setOpen(false);
    setCanReview(false);
    setNote("");
    setDecision("");
    if (changed.current) onChanged?.();
    changed.current = false;
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (result && decision && note.trim()) void save({ screening_id: result.id, decision, note: note.trim() });
  }

  const status = result?.decision ?? result?.status ?? legacyStatus ?? "NEEDS_REVIEW";
  const held = result && !result.decision && (legacyStatus === "BLOCKED" || legacyStatus === "FLAGGED");
  const date = (value: string) => formatReadableDate(value, { locale });

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        <StatusBadge code={status} label={t(`sanctions.status.${status}`)} tone={tones[status]} />
        {held && <StatusBadge code={legacyStatus} label={t(`sanctions.status.${legacyStatus}`)} tone={tones[legacyStatus]} />}
      </div>
      <div>
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          {t(result ? "sanctions.view" : "sanctions.screen")}
        </Button>
      </div>
      <Dialog open={open} onClose={close} title={t("sanctions.title")} description={name}>
        <div className="space-y-4">
          {result && (
            <div className="space-y-2 text-sm">
              <StatusBadge code={status} label={t(`sanctions.status.${status}`)} tone={tones[status]} />
              <p>{t("sanctions.checkedOn").replace("{date}", date(result.checked_at))}</p>
              <ul className="space-y-1 text-secondary">
                {result.lists_checked.map((list) => (
                  <li key={list}>
                    {t(`sanctions.list.${list}`)} · {date(result.list_dates[list]!)}
                    {result.stale_lists.includes(list) && ` · ${t("sanctions.status.STALE")}`}
                  </li>
                ))}
                {result.unavailable_lists.map((list) => (
                  <li key={list}>{t(`sanctions.list.${list}`)} · {t("sanctions.status.NOT_CONNECTED")}</li>
                ))}
              </ul>
              {result.matches.length > 0 && (
                <ul className="space-y-1">
                  {result.matches.map((match) => (
                    <li key={`${match.list}:${match.entry_id}`}>
                      {match.name} · {t(`sanctions.list.${match.list}`)} · {match.entry_id} · {t(`sanctions.match.${match.strength}`)}
                      {" "}{new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(match.score)}
                    </li>
                  ))}
                </ul>
              )}
              {result.note && <p className="whitespace-pre-wrap">{result.note}</p>}
            </div>
          )}
          <Button variant="secondary" disabled={busy} onClick={() => void save()}>
            {t(busy ? "sanctions.saving" : "sanctions.screen")}
          </Button>
          {result && canReview && (
            <form className="space-y-3 border-t border-border pt-4" onSubmit={review}>
              <Field label={t("sanctions.decision")}>
                <Select required value={decision} onChange={(event) => setDecision(event.target.value as SanctionsDecision | "")} disabled={busy}>
                  <option value="">{t("sanctions.chooseDecision")}</option>
                  <option value="CLEARED">{t("sanctions.status.CLEARED")}</option>
                  <option value="CONFIRMED_MATCH">{t("sanctions.status.CONFIRMED_MATCH")}</option>
                </Select>
              </Field>
              <Field label={t("sanctions.note")}>
                <Textarea required maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} disabled={busy} />
              </Field>
              <Button type="submit" disabled={busy || !decision || !note.trim()}>{t("sanctions.saveDecision")}</Button>
            </form>
          )}
          {error && <p role="alert" className="text-sm text-critical">{t(error)}</p>}
        </div>
      </Dialog>
    </div>
  );
}
