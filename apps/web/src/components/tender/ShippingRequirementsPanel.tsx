"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
const SupplyRouteMap = dynamic(() => import("@/components/charts/SupplyRouteMap").then((m) => m.SupplyRouteMap));
import { ExternalTextLink } from "@/components/tender/NoticeFacts";
import { ProvenanceLabel } from "@/components/tender/ProvenanceLabel";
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
  replaceSupplyRoute,
} from "@/lib/bffClient";
import { formatMoney, formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type {
  CostKind,
  CostLineSource,
  CustomsTreatment,
  OriginEligibilityItem,
  OriginStatus,
  RequirementItem,
  RequirementStatus,
  RankedSupplyOptionItem,
  ReasonItem,
  RouteMode,
  SupplyBasis,
  SupplyOptionItem,
  SupplyOptionsResponse,
} from "@/lib/types";

const COST_KINDS: CostKind[] = ["FREIGHT", "INSURANCE", "DUTY", "HANDLING", "INLAND", "BANK_FEE", "OTHER"];

/** A figure is checked only when it rests on a confirmed quote or an official tariff; a typed figure needs review. */
function costProvenanceStatus(source: CostLineSource): "VERIFIED" | "NEEDS_REVIEW" {
  return source === "ENTERED" ? "NEEDS_REVIEW" : "VERIFIED";
}
const CUSTOMS_TREATMENTS: CustomsTreatment[] = ["EXEMPT", "PREFERENTIAL", "STANDARD", "UNKNOWN"];
const ROUTE_MODES: RouteMode[] = ["SEA", "AIR", "ROAD", "RAIL"];
const MAX_LEGS = 20;
const ISO2 = /^[A-Z]{2}$/;
const ISO3 = /^[A-Z]{3}$/;
const AMOUNT = /^\d+(\.\d{1,4})?$/;
const DAYS = /^\d{1,3}$/;
const HTTPS = /^https:\/\/\S+$/;

const MODE_LABEL: Record<RouteMode, { en: string; fr: string }> = {
  SEA: { en: "Sea", fr: "Mer" },
  AIR: { en: "Air", fr: "Aérien" },
  ROAD: { en: "Road", fr: "Route" },
  RAIL: { en: "Rail", fr: "Rail" },
};
const TREATMENT_LABEL: Record<CustomsTreatment, { en: string; fr: string }> = {
  EXEMPT: { en: "Exempt", fr: "Exonéré" },
  PREFERENTIAL: { en: "Preferential", fr: "Préférentiel" },
  STANDARD: { en: "Standard", fr: "Standard" },
  UNKNOWN: { en: "Not recorded", fr: "Non renseigné" },
};

const todayIso = () => new Date().toISOString().slice(0, 10);

function errorText(err: unknown, fr: boolean): string {
  if (err instanceof BffHttpError && err.status === 403) {
    return fr ? "Action non autorisée pour votre compte." : "Your account cannot do this.";
  }
  return fr ? "Enregistrement impossible. Réessayez." : "Could not save. Try again.";
}

/** Words a reason in EN or FR from its code. An unknown code falls back to "Not calculated." rather than showing raw data. */
function reasonText(reason: ReasonItem, fr: boolean): string {
  const p = reason.params;
  const days = Number(p.days);
  const dayWord = days === 1 ? (fr ? "jour" : "day") : fr ? "jours" : "days";
  const treatment = (value: unknown) => {
    const label = TREATMENT_LABEL[value as CustomsTreatment];
    return (fr ? label.fr : label.en).toLowerCase();
  };
  switch (reason.code) {
    case "MIXED_CURRENCY_LINES": {
      const others = (p.other_currencies as string[]).join(", ");
      return fr
        ? `Les lignes de coût sont en ${p.option_currency} et ${others}. Aucun taux n'est saisi, elles ne sont pas additionnées.`
        : `Cost lines are in ${p.option_currency} and ${others}. No rate is entered, so they are not summed.`;
    }
    case "LOWER_LANDED_COST":
      return fr ? `Coût rendu inférieur de ${p.amount} ${p.currency}` : `Lower landed cost by ${p.amount} ${p.currency}`;
    case "SAME_COST_EARLIER_ARRIVAL":
      return fr
        ? `Même coût rendu, arrive ${days} ${dayWord} plus tôt`
        : `Same landed cost, arrives ${days} ${dayWord} earlier`;
    case "SAME_COST_ARRIVAL_RECORDED_HERE_ONLY":
      return fr
        ? "Même coût rendu ; une date d'arrivée est enregistrée pour cette option seulement."
        : "Same landed cost; this option has an arrival date recorded and the next one does not.";
    case "CUSTOMS_TREATMENT_AHEAD":
      return fr
        ? `Même coût rendu et arrivée ; traitement douanier : ${treatment(p.treatment)}, le suivant : ${treatment(p.next_treatment)}.`
        : `Same landed cost and arrival; customs treatment is ${treatment(p.treatment)}, the next is ${treatment(p.next_treatment)}.`;
    case "SHORTER_DISTANCE":
      return fr
        ? `Même coût rendu, arrivée et traitement douanier ; ${p.km} km de moins.`
        : `Same landed cost, arrival and customs treatment; ${p.km} km shorter.`;
    case "DISTANCE_RECORDED_HERE_ONLY":
      return fr
        ? "Même coût rendu, arrivée et traitement douanier ; distance totale enregistrée pour cette option seulement."
        : "Same landed cost, arrival and customs treatment; total distance is recorded for this option only.";
    case "SAME_ON_EVERY_RULE":
      return fr ? "Identique sur chaque critère ; classée par référence d'option." : "Same on every rule; listed by option reference.";
    default:
      return fr ? "Non calculé." : "Not calculated.";
  }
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

type LegDraft = {
  from: string;
  to: string;
  mode: RouteMode;
  transit: string;
  clearance: string;
  storage: string;
  distance: string;
};

const blankLeg = (): LegDraft => ({ from: "", to: "", mode: "SEA", transit: "", clearance: "", storage: "", distance: "" });

/** The route of one option, and how its customs treatment was read. The whole route is saved at once. */
function RouteDialog({
  tenderId,
  option,
  onClose,
  onSaved,
}: {
  tenderId: string;
  option: SupplyOptionItem | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [treatment, setTreatment] = useState<CustomsTreatment>("UNKNOWN");
  const [source, setSource] = useState("");
  const [legs, setLegs] = useState<LegDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!option) return;
    setTreatment(option.customs_treatment);
    setSource(option.treatment_source ?? "");
    setLegs(
      option.route_legs.map((leg) => ({
        from: leg.from_point,
        to: leg.to_point,
        mode: leg.mode,
        transit: String(leg.transit_days),
        clearance: leg.clearance_days === null ? "" : String(leg.clearance_days),
        storage: leg.storage_days === null ? "" : String(leg.storage_days),
        distance: leg.distance_km ?? "",
      }))
    );
    setError(null);
  }, [option]);

  const updateLeg = (index: number, patch: Partial<LegDraft>) =>
    setLegs(legs.map((leg, i) => (i === index ? { ...leg, ...patch } : leg)));

  const save = async () => {
    if (!option) return;
    const sourceText = source.trim();
    if (treatment !== "UNKNOWN" && !sourceText) {
      setError(fr ? "Indiquez où vous avez lu ce traitement douanier." : "Say where you read this customs treatment.");
      return;
    }
    for (const leg of legs) {
      if (!leg.from.trim() || !leg.to.trim()) {
        setError(fr ? "Chaque tronçon a un point de départ et un point d'arrivée." : "Every leg needs a start point and an end point.");
        return;
      }
      const days = [leg.transit, leg.clearance, leg.storage].map((value) => value.trim());
      if (!DAYS.test(days[0]) || days.slice(1).some((value) => value !== "" && !DAYS.test(value))) {
        setError(fr ? "Les délais sont des nombres entiers de jours." : "Days must be whole numbers.");
        return;
      }
      if (leg.distance.trim() !== "" && !AMOUNT.test(leg.distance.trim())) {
        setError(fr ? "Distance invalide : jusqu'à 4 décimales." : "Invalid distance: up to 4 decimals.");
        return;
      }
    }
    setSaving(true);
    setError(null);
    try {
      await replaceSupplyRoute(
        tenderId,
        option.id,
        {
          customs_treatment: treatment,
          treatment_source: sourceText || null,
          legs: legs.map((leg) => ({
            from_point: leg.from.trim(),
            to_point: leg.to.trim(),
            mode: leg.mode,
            transit_days: Number(leg.transit.trim()),
            clearance_days: leg.clearance.trim() ? Number(leg.clearance.trim()) : null,
            storage_days: leg.storage.trim() ? Number(leg.storage.trim()) : null,
            distance_km: leg.distance.trim() || null,
            note: null,
          })),
        },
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
      open={option !== null}
      onClose={onClose}
      size="lg"
      title={fr ? "Itinéraire et douane" : "Route and customs"}
      description={option ? `${option.label} · ${option.origin_country}` : undefined}
      data-testid="route-dialog"
      footer={
        <Button variant="primary" loading={saving} data-testid="route-save" onClick={() => void save()}>
          {fr ? "Enregistrer l'itinéraire" : "Save route"}
        </Button>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={fr ? "Traitement douanier" : "Customs treatment"} hint={fr ? "Tel qu'indiqué par la source." : "As stated by the source."}>
            <Select
              data-testid="route-customs"
              value={treatment}
              onChange={(e) => setTreatment(e.target.value as CustomsTreatment)}
            >
              {CUSTOMS_TREATMENTS.map((value) => (
                <option key={value} value={value}>
                  {fr ? TREATMENT_LABEL[value].fr : TREATMENT_LABEL[value].en}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={fr ? "Où vous l'avez lu" : "Where you read it"} hint={fr ? "Obligatoire sauf « Non renseigné »." : "Required unless Not recorded."}>
            <Input data-testid="route-customs-source" maxLength={300} value={source} onChange={(e) => setSource(e.target.value)} />
          </Field>
        </div>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-foreground">
            {fr ? "Tronçons, du départ à la destination" : "Legs, from origin to destination"}
          </legend>
          {legs.length === 0 ? (
            <p className="text-sm text-muted">{fr ? "Aucun tronçon enregistré." : "No legs recorded."}</p>
          ) : null}
          {legs.map((leg, index) => (
            <div
              key={index}
              data-testid="route-leg"
              className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_7rem_5rem_5rem_5rem_6rem_auto] sm:items-end"
            >
              <Input
                aria-label={fr ? `Départ, tronçon ${index + 1}` : `From, leg ${index + 1}`}
                data-testid={`route-leg-from-${index}`}
                value={leg.from}
                onChange={(e) => updateLeg(index, { from: e.target.value })}
              />
              <Input
                aria-label={fr ? `Arrivée, tronçon ${index + 1}` : `To, leg ${index + 1}`}
                data-testid={`route-leg-to-${index}`}
                value={leg.to}
                onChange={(e) => updateLeg(index, { to: e.target.value })}
              />
              <Select
                aria-label={fr ? `Mode, tronçon ${index + 1}` : `Mode, leg ${index + 1}`}
                data-testid={`route-leg-mode-${index}`}
                value={leg.mode}
                onChange={(e) => updateLeg(index, { mode: e.target.value as RouteMode })}
              >
                {ROUTE_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {fr ? MODE_LABEL[mode].fr : MODE_LABEL[mode].en}
                  </option>
                ))}
              </Select>
              <Input
                aria-label={fr ? `Transit en jours, tronçon ${index + 1}` : `Transit days, leg ${index + 1}`}
                inputMode="numeric"
                data-testid={`route-leg-transit-${index}`}
                value={leg.transit}
                onChange={(e) => updateLeg(index, { transit: e.target.value })}
              />
              <Input
                aria-label={fr ? `Dédouanement en jours, tronçon ${index + 1}` : `Clearance days, leg ${index + 1}`}
                inputMode="numeric"
                value={leg.clearance}
                onChange={(e) => updateLeg(index, { clearance: e.target.value })}
              />
              <Input
                aria-label={fr ? `Stockage en jours, tronçon ${index + 1}` : `Storage days, leg ${index + 1}`}
                inputMode="numeric"
                value={leg.storage}
                onChange={(e) => updateLeg(index, { storage: e.target.value })}
              />
              <Input
                aria-label={fr ? `Distance en km, tronçon ${index + 1}` : `Distance km, leg ${index + 1}`}
                inputMode="decimal"
                value={leg.distance}
                onChange={(e) => updateLeg(index, { distance: e.target.value })}
              />
              <Button
                variant="ghost"
                size="sm"
                aria-label={fr ? `Retirer le tronçon ${index + 1}` : `Remove leg ${index + 1}`}
                onClick={() => setLegs(legs.filter((_, i) => i !== index))}
              >
                {fr ? "Retirer" : "Remove"}
              </Button>
            </div>
          ))}
          {legs.length < MAX_LEGS ? (
            <Button variant="ghost" size="sm" data-testid="route-leg-add" onClick={() => setLegs([...legs, blankLeg()])}>
              {fr ? "Ajouter un tronçon" : "Add a leg"}
            </Button>
          ) : null}
        </fieldset>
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
  const [routing, setRouting] = useState<SupplyOptionItem | null>(null);
  const [selectedRoute, setSelectedRoute] = useState<string | null>(null);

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
            {options.length > 0 ? <SupplyRouteMap options={options} selected={selectedRoute} onSelect={setSelectedRoute} /> : null}
            {options.length === 0 ? (
              <EmptyState title={fr ? "Aucune option" : "No supply options yet"} />
            ) : (
              <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-labelledby="supply-ranking-caption">
                <table className="w-full min-w-[48rem] text-sm" data-testid="supply-options-table">
                  <caption id="supply-ranking-caption" className="sr-only">{fr ? "Options d'approvisionnement" : "Supply options"}</caption>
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
                          <Button variant="ghost" size="sm" aria-pressed={selectedRoute === row.option.id} onClick={() => setSelectedRoute(row.option.id)}>{row.option.label}</Button>
                          <span className="block text-xs text-muted">{row.option.origin_country} · {row.option.currency}</span>
                          {row.option.quote_ref ? (
                            <span className="block font-mono text-xs text-muted">{`${fr ? "Réf. offre" : "Quote ref"} ${row.option.quote_ref}`}</span>
                          ) : null}
                          <span className="block text-xs text-muted" data-testid="route-summary">
                            {row.option.route_legs.length === 0
                              ? `${fr ? "Itinéraire" : "Route"}: ${fr ? "Non renseigné" : "Not recorded"}`
                              : `${fr ? "Porte à porte" : "Door to door"}: ${
                                  row.door_to_door_days !== null
                                    ? `${row.door_to_door_days} ${fr ? "jours" : "days"}`
                                    : fr ? "Non renseigné" : "Not recorded"
                                } · ${row.exit_point ?? (fr ? "Non renseigné" : "Not recorded")} → ${
                                  row.entry_point ?? (fr ? "Non renseigné" : "Not recorded")
                                }`}
                          </span>
                          <span className="block text-xs text-muted" data-testid="customs-treatment">
                            {`${fr ? "Douane" : "Customs"}: ${fr ? TREATMENT_LABEL[row.customs_treatment].fr : TREATMENT_LABEL[row.customs_treatment].en}`}
                            {row.option.treatment_source ? ` · ${row.option.treatment_source}` : ""}
                          </span>
                          {row.option.cost_lines.length > 0 ? (
                            <ul className="mt-2 space-y-1" data-testid="option-cost-lines">
                              {row.option.cost_lines.map((line, index) => (
                                <li key={index} className="flex flex-wrap items-center gap-2 text-xs text-secondary">
                                  <span>{codeLabel(line.kind, locale)}</span>
                                  <span className="tabular-nums">{formatMoney(line.amount, row.option.currency, locale, { exact: true })}</span>
                                  <ProvenanceLabel kind="cost" source={line.source} status={costProvenanceStatus(line.source)} />
                                </li>
                              ))}
                            </ul>
                          ) : null}
                          {row.reasons.map((reason, index) => (
                            <span key={index} className="block text-xs text-secondary" data-testid="rank-reason">{reasonText(reason, fr)}</span>
                          ))}
                          <Button
                            variant="ghost"
                            size="sm"
                            data-testid={`supply-route-edit-${row.option.id}`}
                            onClick={() => setRouting(row.option)}
                          >
                            {fr ? "Itinéraire et douane" : "Route and customs"}
                          </Button>
                        </td>
                        <td className="py-2 pr-3"><StatusBadge code={row.option.basis} /></td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {row.landed_total !== null && row.landed_total_currency !== null ? (
                            formatMoney(row.landed_total, row.landed_total_currency, locale, { exact: true })
                          ) : (
                            <span className="block max-w-[28ch] whitespace-normal text-left text-xs text-caution" data-testid="landed-total-reason">
                              {row.landed_total_reason ? reasonText(row.landed_total_reason, fr) : (fr ? "Non calculé." : "Not calculated.")}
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
            <RouteDialog tenderId={tenderId} option={routing} onClose={() => setRouting(null)} onSaved={() => void load()} />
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
