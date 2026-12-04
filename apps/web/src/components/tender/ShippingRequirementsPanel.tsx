"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ExternalTextLink } from "@/components/tender/NoticeFacts";
import { Button, Dialog, EmptyState, Field, Input, Panel, Select, Skeleton, StatusBadge } from "@/components/ui";
import {
  BffHttpError,
  checkRequirement,
  createRequirement,
  createSupplyOption,
  listOriginEligibility,
  listRequirements,
  listSupplyOptions,
  recordOriginEligibility,
} from "@/lib/bffClient";
import { formatMoney, formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type {
  CostKind,
  OriginEligibilityItem,
  OriginStatus,
  RequirementItem,
  RequirementStatus,
  RankedSupplyOptionItem,
  SupplyBasis,
  SupplyOptionsResponse,
} from "@/lib/types";

const COST_KINDS: CostKind[] = ["FREIGHT", "INSURANCE", "DUTY", "HANDLING", "INLAND", "BANK_FEE", "OTHER"];
const ISO2 = /^[A-Z]{2}$/;
const ISO3 = /^[A-Z]{3}$/;
const AMOUNT = /^\d+(\.\d{1,4})?$/;
const HTTPS = /^https:\/\/\S+$/;

const todayIso = () => new Date().toISOString().slice(0, 10);

function errorText(err: unknown, fr: boolean): string {
  if (err instanceof BffHttpError && err.status === 403) {
    return fr ? "Action non autorisée pour votre compte." : "Your account cannot do this.";
  }
  return fr ? "Enregistrement impossible. Réessayez." : "Could not save. Try again.";
}

function OriginStatusBadge({ status }: { status: OriginStatus }) {
  return <StatusBadge code={status} />;
}

function AddOptionDialog({
  tenderId,
  open,
  onClose,
  onSaved,
}: {
  tenderId: string;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const blank = {
    label: "",
    origin: "",
    currency: "",
    basis: "ESTIMATE" as SupplyBasis,
    quoteRef: "",
    shipOn: "",
    arrivalOn: "",
    transit: "",
  };
  const [form, setForm] = useState(blank);
  const [lines, setLines] = useState<Array<{ kind: CostKind; amount: string; note: string }>>([
    { kind: "FREIGHT", amount: "", note: "" },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const costLines = lines.filter((line) => line.amount.trim() !== "");
    if (!form.label.trim() || !ISO2.test(form.origin) || !ISO3.test(form.currency)) {
      setError(fr ? "Libellé, pays d'origine (2 lettres) et devise (3 lettres) sont requis." : "Label, origin country (2 letters) and currency (3 letters) are required.");
      return;
    }
    if (costLines.some((line) => !AMOUNT.test(line.amount.trim()))) {
      setError(fr ? "Montant invalide : jusqu'à 4 décimales." : "Invalid amount: up to 4 decimals.");
      return;
    }
    const quoteRef = form.quoteRef.trim();
    if (form.basis === "CONFIRMED" && !quoteRef) {
      setError(fr ? "Une option confirmée exige la référence de l'offre écrite du fournisseur." : "A confirmed option needs the reference of the supplier's written quote.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createSupplyOption(
        tenderId,
        {
          label: form.label.trim(),
          origin_country: form.origin,
          currency: form.currency,
          basis: form.basis,
          quote_ref: quoteRef || null,
          ship_on: form.shipOn || null,
          arrival_on: form.arrivalOn || null,
          transit_days: form.transit ? Number(form.transit) : null,
          cost_lines: costLines.map((line) => ({
            kind: line.kind,
            amount: line.amount.trim(),
            note: line.note.trim() || null,
          })),
        },
        crypto.randomUUID()
      );
      setForm(blank);
      setLines([{ kind: "FREIGHT", amount: "", note: "" }]);
      onSaved();
      onClose();
    } catch (err: unknown) {
      setError(errorText(err, fr));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={fr ? "Ajouter une option d'approvisionnement" : "Add a supply option"}
      description={
        fr
          ? "Chaque coût est saisi par vous. Le droit de douane est un taux que vous entrez à partir du tarif officiel."
          : "Every cost is entered by you. Duty is a rate you enter from the official tariff."
      }
      data-testid="add-supply-option-dialog"
      footer={
        <Button type="submit" form="supply-option-form" variant="primary" loading={saving} data-testid="supply-option-submit">
          {fr ? "Enregistrer l'option" : "Save option"}
        </Button>
      }
    >
      <form id="supply-option-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => void submit(e)}>
        <Field label={fr ? "Libellé" : "Label"} className="sm:col-span-2">
          <Input data-testid="supply-label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
        </Field>
        <Field label={fr ? "Pays d'origine" : "Origin country"} hint="ISO 3166 alpha-2, e.g. DE">
          <Input data-testid="supply-origin" maxLength={2} value={form.origin} onChange={(e) => setForm({ ...form, origin: e.target.value.toUpperCase() })} />
        </Field>
        <Field label={fr ? "Devise" : "Currency"} hint="ISO 4217, e.g. EUR">
          <Input data-testid="supply-currency" maxLength={3} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} />
        </Field>
        <Field label={fr ? "Base du chiffrage" : "Basis"} hint={fr ? "Estimation ou prix confirmé par écrit." : "An estimate, or a price confirmed in writing."}>
          <Select data-testid="supply-basis" value={form.basis} onChange={(e) => setForm({ ...form, basis: e.target.value as SupplyBasis })}>
            <option value="ESTIMATE">{codeLabel("ESTIMATE", locale)}</option>
            <option value="CONFIRMED">{codeLabel("CONFIRMED", locale)}</option>
          </Select>
        </Field>
        <Field
          label={fr ? "Référence de l'offre" : "Quote reference"}
          hint={form.basis === "CONFIRMED" ? (fr ? "Obligatoire pour une option confirmée." : "Required for a confirmed option.") : (fr ? "Facultatif." : "Optional.")}
        >
          <Input data-testid="supply-quote-ref" maxLength={120} value={form.quoteRef} onChange={(e) => setForm({ ...form, quoteRef: e.target.value })} />
        </Field>
        <Field label={fr ? "Date d'expédition" : "Ship on"}>
          <Input type="date" value={form.shipOn} onChange={(e) => setForm({ ...form, shipOn: e.target.value })} />
        </Field>
        <Field label={fr ? "Délai de transit (jours)" : "Transit days"}>
          <Input inputMode="numeric" value={form.transit} onChange={(e) => setForm({ ...form, transit: e.target.value })} />
        </Field>
        <Field label={fr ? "Arrivée prévue" : "Arrival on"}>
          <Input type="date" value={form.arrivalOn} onChange={(e) => setForm({ ...form, arrivalOn: e.target.value })} />
        </Field>

        <fieldset className="space-y-3 sm:col-span-2">
          <legend className="text-sm font-medium text-foreground">{fr ? "Lignes de coût (saisies par vous)" : "Cost lines (entered by you)"}</legend>
          {lines.map((line, index) => (
            <div key={index} className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_8rem_1fr]">
              <Select
                aria-label={fr ? "Type de coût" : "Cost type"}
                value={line.kind}
                onChange={(e) => setLines(lines.map((l, i) => (i === index ? { ...l, kind: e.target.value as CostKind } : l)))}
              >
                {COST_KINDS.map((kind) => (
                  <option key={kind} value={kind}>{codeLabel(kind, locale)}</option>
                ))}
              </Select>
              <Input
                aria-label={fr ? "Montant" : "Amount"}
                inputMode="decimal"
                value={line.amount}
                onChange={(e) => setLines(lines.map((l, i) => (i === index ? { ...l, amount: e.target.value } : l)))}
              />
              <Input
                aria-label={fr ? "Note" : "Note"}
                value={line.note}
                onChange={(e) => setLines(lines.map((l, i) => (i === index ? { ...l, note: e.target.value } : l)))}
              />
            </div>
          ))}
          {lines.length < 20 ? (
            <Button variant="ghost" size="sm" onClick={() => setLines([...lines, { kind: "OTHER", amount: "", note: "" }])}>
              {fr ? "Ajouter une ligne" : "Add a line"}
            </Button>
          ) : null}
        </fieldset>
        {error ? <p role="alert" className="text-sm font-medium text-critical sm:col-span-2">{error}</p> : null}
      </form>
    </Dialog>
  );
}

function CheckRequirementDialog({
  tenderId,
  item,
  onClose,
  onSaved,
}: {
  tenderId: string;
  item: RequirementItem | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [status, setStatus] = useState<RequirementStatus>("MET");
  const [url, setUrl] = useState("");
  const [checkedOn, setCheckedOn] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!item) return;
    setStatus(item.status);
    setUrl(item.official_url ?? "");
    setCheckedOn(todayIso());
    setError(null);
  }, [item]);

  const save = async () => {
    if (!item) return;
    const officialUrl = url.trim() || null;
    if (officialUrl && !HTTPS.test(officialUrl)) {
      setError(fr ? "Le lien officiel doit commencer par https://." : "The official link must start with https://.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await checkRequirement(
        tenderId,
        item.id,
        { status, official_url: officialUrl, last_checked_on: checkedOn },
        crypto.randomUUID()
      );
      onSaved();
      onClose();
    } catch (err: unknown) {
      setError(errorText(err, fr));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={item !== null}
      onClose={onClose}
      title={fr ? "Marquer comme vérifié" : "Mark checked"}
      description={item?.label}
      data-testid="check-requirement-dialog"
      footer={
        <Button variant="primary" loading={saving} data-testid="requirement-check-submit" onClick={() => void save()}>
          {fr ? "Enregistrer la vérification" : "Save check"}
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label={fr ? "Statut" : "Status"}>
          <Select data-testid="requirement-status" value={status} onChange={(e) => setStatus(e.target.value as RequirementStatus)}>
            <option value="MET">{fr ? "Satisfait" : "Met"}</option>
            <option value="OPEN">{fr ? "Ouvert" : "Open"}</option>
            <option value="NOT_APPLICABLE">{fr ? "Non applicable" : "Not applicable"}</option>
          </Select>
        </Field>
        <Field label={fr ? "Page officielle (https)" : "Official page (https)"}>
          <Input data-testid="requirement-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        <Field label={fr ? "Vérifié le" : "Checked on"}>
          <Input data-testid="requirement-checked-on" type="date" value={checkedOn} onChange={(e) => setCheckedOn(e.target.value)} />
        </Field>
        {error ? <p role="alert" className="text-sm font-medium text-critical">{error}</p> : null}
      </div>
    </Dialog>
  );
}

/** Supply options, origin eligibility and the requirements checklist. Ranking is the API's, never re-sorted here. */
export function ShippingRequirementsPanel({ tenderId, refreshKey }: { tenderId: string; refreshKey: number }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [supply, setSupply] = useState<SupplyOptionsResponse | null>(null);
  const [origins, setOrigins] = useState<OriginEligibilityItem[] | null>(null);
  const [requirements, setRequirements] = useState<RequirementItem[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [checking, setChecking] = useState<RequirementItem | null>(null);
  const [requiredBy, setRequiredBy] = useState("");
  const [originForm, setOriginForm] = useState({ country: "", eligible: "true", note: "" });
  const [originError, setOriginError] = useState<string | null>(null);
  const [reqLabel, setReqLabel] = useState("");
  const [reqUrl, setReqUrl] = useState("");

  const load = useCallback(async () => {
    try {
      const [s, o, r] = await Promise.all([
        listSupplyOptions(tenderId, requiredBy || undefined),
        listOriginEligibility(tenderId),
        listRequirements(tenderId),
      ]);
      setSupply(s);
      setOrigins(o);
      setRequirements(r.items);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [tenderId, requiredBy]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const saveOrigin = async (event: FormEvent) => {
    event.preventDefault();
    const country = originForm.country.trim().toUpperCase();
    if (!ISO2.test(country) || !originForm.note.trim()) {
      setOriginError(fr ? "Pays (2 lettres) et source requis." : "Country (2 letters) and source are required.");
      return;
    }
    setOriginError(null);
    try {
      await recordOriginEligibility(
        tenderId,
        country,
        { eligible: originForm.eligible === "true", source_note: originForm.note.trim() },
        crypto.randomUUID()
      );
      setOriginForm({ country: "", eligible: "true", note: "" });
      await load();
    } catch (err: unknown) {
      setOriginError(errorText(err, fr));
    }
  };

  const addRequirement = async (event: FormEvent) => {
    event.preventDefault();
    const url = reqUrl.trim() || null;
    if (!reqLabel.trim() || (url && !HTTPS.test(url))) {
      setOriginError(fr ? "Libellé requis ; le lien doit commencer par https://." : "A label is required; the link must start with https://.");
      return;
    }
    try {
      await createRequirement(tenderId, { label: reqLabel.trim(), official_url: url }, crypto.randomUUID());
      setReqLabel("");
      setReqUrl("");
      await load();
    } catch (err: unknown) {
      setOriginError(errorText(err, fr));
    }
  };

  const options: RankedSupplyOptionItem[] = supply?.options ?? [];

  return (
    <Panel
      data-testid="shipping-requirements-panel"
      title={fr ? "Expédition et exigences" : "Shipping & requirements"}
      description={
        fr
          ? "Options de livraison classées par coût rendu et délai, pays d'origine admis et exigences à vérifier."
          : "Supply options ranked by landed cost and arrival, eligible origin countries and the requirements to check."
      }
    >
      {loadFailed && !supply ? (
        <EmptyState tone="error" title={fr ? "Impossible de charger ces données" : "Could not load this section"} action={<Button onClick={() => void load()}>{fr ? "Réessayer" : "Retry"}</Button>} />
      ) : !supply || !origins || !requirements ? (
        <Skeleton lines={4} />
      ) : (
        <div className="space-y-6">
          <section aria-labelledby="supply-heading" className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h3 id="supply-heading" className="text-sm font-semibold">{fr ? "Options d'approvisionnement" : "Supply options"}</h3>
              <div className="flex flex-wrap items-end gap-2">
                <Field label={fr ? "Besoin pour le" : "Needed by"} className="w-44">
                  <Input type="date" data-testid="supply-required-by" value={requiredBy} onChange={(e) => setRequiredBy(e.target.value)} />
                </Field>
                <Button variant="secondary" size="sm" data-testid="supply-add" onClick={() => setAdding(true)}>
                  {fr ? "Ajouter une option" : "Add option"}
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted" data-testid="duty-scope">{supply.duty_scope}</p>
            {options.length === 0 ? (
              <EmptyState title={fr ? "Aucune option" : "No supply options yet"} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="supply-options-table">
                  <caption className="sr-only">{fr ? "Options d'approvisionnement" : "Supply options"}</caption>
                  <thead className="text-left text-xs text-muted">
                    <tr>
                      <th scope="col" className="py-2 pr-3 text-right font-medium">{fr ? "Rang" : "Rank"}</th>
                      <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Option" : "Option"}</th>
                      <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Base" : "Basis"}</th>
                      <th scope="col" className="py-2 pr-3 text-right font-medium">{fr ? "Total rendu" : "Landed total"}</th>
                      <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Origine" : "Origin"}</th>
                      <th scope="col" className="py-2 font-medium">{fr ? "Arrivée" : "Arrival"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {options.map((row) => (
                      <tr key={row.option.id} data-testid="supply-option-row">
                        <td className="py-2 pr-3 text-right tabular-nums">{row.rank ?? "—"}</td>
                        <td className="py-2 pr-3 [overflow-wrap:anywhere]">
                          {row.option.label}
                          <span className="block text-xs text-muted">{row.option.origin_country} · {row.option.currency}</span>
                          {row.option.quote_ref ? (
                            <span className="block font-mono text-xs text-muted">{`${fr ? "Réf. offre" : "Quote ref"} ${row.option.quote_ref}`}</span>
                          ) : null}
                        </td>
                        <td className="py-2 pr-3"><StatusBadge code={row.option.basis} /></td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {row.landed_total !== null && row.landed_total_currency !== null ? (
                            formatMoney(row.landed_total, row.landed_total_currency, locale, { exact: true })
                          ) : (
                            <span className="block max-w-[28ch] whitespace-normal text-left text-xs text-caution" data-testid="landed-total-reason">
                              {row.landed_total_reason ?? (fr ? "Non calculé." : "Not calculated.")}
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3"><OriginStatusBadge status={row.origin_status} /></td>
                        <td className="py-2 text-xs">
                          {row.arrival_on ? formatReadableDate(row.arrival_on, { locale }) : "—"}
                          {row.arrives_before_required === false ? (
                            <span className="block text-critical">{fr ? "Après la date requise" : "After the needed-by date"}</span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <AddOptionDialog tenderId={tenderId} open={adding} onClose={() => setAdding(false)} onSaved={() => void load()} />
          </section>

          <section aria-labelledby="origin-heading" className="space-y-3">
            <h3 id="origin-heading" className="text-sm font-semibold">{fr ? "Éligibilité des pays d'origine" : "Origin eligibility"}</h3>
            {origins.length === 0 ? (
              <EmptyState
                title={fr ? "Aucun pays enregistré" : "No origin country recorded"}
                description={fr ? "Enregistrez si les marchandises d'un pays sont éligibles, avec la règle qui le dit." : "Record whether goods from a country are eligible, with the rule that says so."}
              />
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border" data-testid="origin-list">
                {origins.map((origin) => (
                  <li key={origin.country} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span className="font-mono">{origin.country}</span>
                    <StatusBadge code={origin.eligible ? "ELIGIBLE" : "NOT_ELIGIBLE"} />
                    <span className="min-w-0 basis-full text-xs text-muted [overflow-wrap:anywhere]">{origin.source_note}</span>
                  </li>
                ))}
              </ul>
            )}
            <form className="flex flex-wrap items-end gap-2" data-testid="origin-form" onSubmit={(e) => void saveOrigin(e)}>
              <Field label={fr ? "Pays" : "Country"} className="w-24">
                <Input data-testid="origin-country" maxLength={2} value={originForm.country} onChange={(e) => setOriginForm({ ...originForm, country: e.target.value })} />
              </Field>
              <Field label={fr ? "Éligible" : "Eligible"} className="w-32">
                <Select data-testid="origin-eligible" value={originForm.eligible} onChange={(e) => setOriginForm({ ...originForm, eligible: e.target.value })}>
                  <option value="true">{fr ? "Oui" : "Yes"}</option>
                  <option value="false">{fr ? "Non" : "No"}</option>
                </Select>
              </Field>
              <Field label={fr ? "Source (texte de la règle)" : "Source (rule text)"} className="min-w-0 grow basis-64">
                <Input data-testid="origin-note" value={originForm.note} onChange={(e) => setOriginForm({ ...originForm, note: e.target.value })} />
              </Field>
              <Button type="submit" variant="secondary" size="sm" data-testid="origin-save">
                {fr ? "Enregistrer" : "Record"}
              </Button>
            </form>
          </section>

          <section aria-labelledby="checklist-heading" className="space-y-3">
            <h3 id="checklist-heading" className="text-sm font-semibold">{fr ? "Liste des exigences" : "Requirements checklist"}</h3>
            {requirements.length === 0 ? (
              <EmptyState
                title={fr ? "Aucune exigence" : "No requirements yet"}
                description={fr ? "Ajoutez une exigence ci-dessous, avec la page officielle où la vérifier." : "Add a requirement below, with the official page it is checked against."}
              />
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border" data-testid="requirements-list">
                {requirements.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                    <div className="min-w-0 basis-64 grow">
                      <p className="[overflow-wrap:anywhere]">{item.label}</p>
                      <p className="text-xs text-muted">
                        {item.last_checked_on
                          ? `${fr ? "Vérifié le" : "Checked"} ${formatReadableDate(item.last_checked_on, { locale })}`
                          : fr ? "Jamais vérifié" : "Never checked"}
                        {item.official_url ? (
                          <>
                            {" · "}
                            <ExternalTextLink href={item.official_url}>{fr ? "Source officielle" : "Official source"}</ExternalTextLink>
                          </>
                        ) : null}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge code={item.status} />
                      {item.needs_review ? <StatusBadge code="NEEDS_REVIEW" /> : null}
                      <Button variant="ghost" size="sm" data-testid={`requirement-check-${item.id}`} onClick={() => setChecking(item)}>
                        {fr ? "Marquer comme vérifié" : "Mark checked"}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => void addRequirement(e)}>
              <Field label={fr ? "Nouvelle exigence" : "New requirement"} className="min-w-0 grow basis-64">
                <Input data-testid="requirement-label" value={reqLabel} onChange={(e) => setReqLabel(e.target.value)} />
              </Field>
              <Field label={fr ? "Page officielle (https)" : "Official page (https)"} className="min-w-0 grow basis-64">
                <Input type="url" value={reqUrl} onChange={(e) => setReqUrl(e.target.value)} />
              </Field>
              <Button type="submit" variant="secondary" size="sm">{fr ? "Ajouter" : "Add"}</Button>
            </form>
            {originError ? <p role="alert" className="text-sm font-medium text-critical">{originError}</p> : null}
          </section>

          <CheckRequirementDialog
            tenderId={tenderId}
            item={checking}
            onClose={() => setChecking(null)}
            onSaved={() => void load()}
          />
        </div>
      )}
    </Panel>
  );
}
