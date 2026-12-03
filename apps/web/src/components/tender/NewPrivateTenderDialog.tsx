"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Button, Dialog, Field, Input, Select } from "@/components/ui";
import { BffHttpError, createPrivateTender } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { buildPrivateTenderPayload, MAX_PRIVATE_ITEMS, type PrivateItemForm, type PrivateTenderForm } from "@/lib/privateTender";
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
  items: [],
};

const BLANK_ITEM: PrivateItemForm = { description: "", quantity: "", unit: "" };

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
  const items = form.items ?? [];
  const updateItem = (index: number, patch: Partial<PrivateItemForm>) =>
    update({ items: items.map((row, i) => (i === index ? { ...row, ...patch } : row)) });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const built = buildPrivateTenderPayload(form);
    if (!built.ok) {
      setError(
        built.error === "TIME_NEEDS_TIMEZONE"
          ? fr ? "Indiquez le fuseau horaire de l'heure limite." : "Choose the time zone of the deadline."
          : built.error === "TIMEZONE_INVALID"
            ? fr ? "Fuseau horaire inconnu." : "Unknown time zone."
            : built.error === "ITEM_INVALID"
              ? fr
                ? `Vérifiez les articles : chaque quantité a besoin d'une description, et doit être supérieure à 0 avec 4 décimales au plus (${MAX_PRIVATE_ITEMS} articles au maximum).`
                : `Check the items: each quantity needs a description, and must be above 0 with at most 4 decimals (${MAX_PRIVATE_ITEMS} items at most).`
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

        <fieldset className="space-y-3 sm:col-span-2" data-testid="private-items">
          <legend className="text-sm font-medium text-foreground">{fr ? "Articles (facultatif)" : "Items (optional)"}</legend>
          <p className="text-xs text-muted">
            {fr
              ? "Saisissez seulement ce que vous connaissez. Une quantité ou une unité laissée vide reste vide."
              : "Enter only what you know. A quantity or unit left empty stays empty."}
          </p>
          {items.map((row, index) => (
            <div key={index} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_7rem_6rem_auto]" data-testid="private-item-row">
              <Input
                aria-label={fr ? `Description, article ${index + 1}` : `Description, item ${index + 1}`}
                maxLength={500}
                value={row.description}
                onChange={(e) => updateItem(index, { description: e.target.value })}
              />
              <Input
                aria-label={fr ? `Quantité, article ${index + 1}` : `Quantity, item ${index + 1}`}
                inputMode="decimal"
                value={row.quantity}
                onChange={(e) => updateItem(index, { quantity: e.target.value })}
              />
              <Input
                aria-label={fr ? `Unité, article ${index + 1}` : `Unit, item ${index + 1}`}
                maxLength={32}
                value={row.unit}
                onChange={(e) => updateItem(index, { unit: e.target.value })}
              />
              <Button
                variant="ghost"
                size="sm"
                aria-label={fr ? `Retirer l'article ${index + 1}` : `Remove item ${index + 1}`}
                onClick={() => update({ items: items.filter((_, i) => i !== index) })}
              >
                {fr ? "Retirer" : "Remove"}
              </Button>
            </div>
          ))}
          {items.length < MAX_PRIVATE_ITEMS ? (
            <Button variant="secondary" size="sm" data-testid="private-item-add" onClick={() => update({ items: [...items, BLANK_ITEM] })}>
              {fr ? "Ajouter un article" : "Add item"}
            </Button>
          ) : null}
        </fieldset>
        {error ? (
          <p role="alert" data-testid="private-tender-error" className="text-sm font-medium text-critical sm:col-span-2">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
