"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Button, Dialog, Field, Input, Select } from "@/components/ui";
import { BffHttpError, createPrivateTender } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { buildPrivateTenderPayload, type PrivateTenderForm } from "@/lib/privateTender";
import { COUNTRY_CODES } from "@/lib/sourceRegistry";
import { SECTORS } from "@/lib/sectors";

const EMPTY: PrivateTenderForm = {
  title: "",
  buyerName: "",
  buyerCountry: "",
  sectorCode: "",
  closeDate: "",
  closeTime: "",
  timeZone: "",
};

function detectedTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}

/** A tender entered by hand. It has no official source and is shown with source PRIVATE. */
export function NewPrivateTenderDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (tenderId: string) => void;
}) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [form, setForm] = useState<PrivateTenderForm>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const countryNames = useMemo(() => new Intl.DisplayNames([locale], { type: "region" }), [locale]);
  const countries = useMemo(
    () => COUNTRY_CODES.map((code) => ({ code, name: countryNames.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, locale)),
    [countryNames, locale]
  );

  const update = (patch: Partial<PrivateTenderForm>) => setForm((current) => ({ ...current, ...patch }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const built = buildPrivateTenderPayload(form);
    if (!built.ok) {
      setError(
        built.error === "TIME_NEEDS_TIMEZONE"
          ? fr ? "Indiquez le fuseau horaire de l'heure limite." : "Choose the time zone of the deadline."
          : built.error === "TIMEZONE_INVALID"
            ? fr ? "Fuseau horaire inconnu." : "Unknown time zone."
            : fr ? "Date ou heure invalide." : "Invalid date or time."
      );
      return;
    }
    if (form.closeTime && !form.closeDate) {
      setError(fr ? "Indiquez aussi la date limite." : "Enter the deadline date too.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await createPrivateTender(built.payload, crypto.randomUUID());
      setForm(EMPTY);
      onCreated(created.tender_id);
    } catch (err: unknown) {
      setError(
        err instanceof BffHttpError && err.status === 422
          ? fr ? "Vérifiez les champs : le titre, l'acheteur, le pays et le secteur sont requis." : "Check the fields: title, buyer, country and sector are required."
          : fr ? "Création impossible. Réessayez." : "Could not create the tender. Try again."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={fr ? "Nouvelle demande privée" : "New private request"}
      description={
        fr
          ? "Saisie à la main. Aucune source officielle n'est associée à cette demande."
          : "Entered by hand. No official source is attached to this request."
      }
      data-testid="new-private-tender-dialog"
      footer={
        <Button type="submit" form="new-private-tender-form" variant="primary" loading={saving} data-testid="private-tender-submit">
          {fr ? "Créer la demande" : "Create request"}
        </Button>
      }
    >
      <form id="new-private-tender-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => void submit(e)}>
        <Field label={fr ? "Titre" : "Title"} className="sm:col-span-2">
          <Input data-testid="private-title" value={form.title} onChange={(e) => update({ title: e.target.value })} />
        </Field>
        <Field label={fr ? "Acheteur" : "Buyer"}>
          <Input data-testid="private-buyer" value={form.buyerName} onChange={(e) => update({ buyerName: e.target.value })} />
        </Field>
        <Field label={fr ? "Pays" : "Country"}>
          <Select data-testid="private-country" value={form.buyerCountry} onChange={(e) => update({ buyerCountry: e.target.value })}>
            <option value="">{fr ? "Choisir…" : "Choose…"}</option>
            {countries.map((c) => (
              <option key={c.code} value={c.code}>{c.name}</option>
            ))}
          </Select>
        </Field>
        <Field label={fr ? "Secteur" : "Sector"} className="sm:col-span-2">
          <Select data-testid="private-sector" value={form.sectorCode} onChange={(e) => update({ sectorCode: e.target.value })}>
            <option value="">{fr ? "Choisir…" : "Choose…"}</option>
            {SECTORS.map((s) => (
              <option key={s.id} value={s.id}>{s[locale]}</option>
            ))}
          </Select>
        </Field>
        <Field label={fr ? "Date limite (facultatif)" : "Deadline date (optional)"}>
          <Input type="date" data-testid="private-close-date" value={form.closeDate} onChange={(e) => update({ closeDate: e.target.value })} />
        </Field>
        <Field label={fr ? "Heure limite (facultatif)" : "Deadline time (optional)"} hint={fr ? "Sans heure, aucune heure n'est enregistrée." : "Without a time, no time is recorded."}>
          <Input type="time" data-testid="private-close-time" value={form.closeTime} onChange={(e) => update({ closeTime: e.target.value })} />
        </Field>
        <Field label={fr ? "Fuseau horaire" : "Time zone"} className="sm:col-span-2" hint={fr ? "Requis avec une heure. Nom IANA, ex. Europe/Paris." : "Required with a time. IANA name, e.g. Europe/Paris."}>
          <Input
            data-testid="private-timezone"
            list="private-timezones"
            value={form.timeZone}
            placeholder={detectedTimeZone()}
            onChange={(e) => update({ timeZone: e.target.value })}
          />
          <datalist id="private-timezones">
            {detectedTimeZone() ? <option value={detectedTimeZone()} /> : null}
          </datalist>
        </Field>
        {error ? (
          <p role="alert" data-testid="private-tender-error" className="text-sm font-medium text-critical sm:col-span-2">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
