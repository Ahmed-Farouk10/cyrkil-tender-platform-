"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import { useTenderSuppliers } from "@/components/sourcing/useTenderSuppliers";
import { Button, Dialog, Drawer, EmptyState, Field, Input, Panel, Select, Skeleton, StatusBadge, Textarea } from "@/components/ui";
import {
  BffHttpError,
  compareQuotes,
  confirmBidInputItem,
  createRfq,
  extractBidInputs,
  getBidCard,
  getBidDraft,
  getBidInputs,
  listAddenda,
  listEnquiryDrafts,
  listQuotes,
  listRfqs,
  recordBidDecision,
  recordQuote,
  replyToEnquiry,
} from "@/lib/bffClient";
import { deadlineKindLabel, droppedText, withConfirmed } from "@/lib/bidInputs";
import { aiWordingLabel, citationLabel, highlightSegments } from "@/lib/documentQa";
import { formatMoney, formatQty, formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type {
  AddendumItem,
  AskSource,
  BidCardResponse,
  BidDecisionValue,
  BidInputItem,
  BidInputsResponse,
  ClauseCardItem,
  CompareQuotesResponse,
  EnquiryDraftItem,
  Incoterm,
  QuoteBasis,
  QuoteListItem,
  RfqItem,
} from "@/lib/types";

const INCOTERMS: Incoterm[] = ["EXW", "FOB", "CIF", "CIP", "DAP", "DDP"];
const BASES: QuoteBasis[] = ["ESTIMATE", "CONFIRMED"];
const CURRENCY = /^[A-Z]{3}$/;
const DECIMAL = /^\d+(\.\d{1,4})?$/;

function errorText(err: unknown, fr: boolean): string {
  if (err instanceof BffHttpError && err.status === 403) {
    return fr ? "Seul le signataire autorisé peut effectuer cette action." : "Only the authorised signatory can do this.";
  }
  return fr ? "Enregistrement impossible. Réessayez." : "Could not save. Try again.";
}

/** The message the API gave, when it gave one in words; otherwise the fallback. */
function apiMessage(err: unknown, fallback: string): string {
  if (err instanceof BffHttpError) {
    if (typeof err.detail === "string") return err.detail;
    const message = (err.detail as { message?: unknown } | null)?.message;
    if (typeof message === "string") return message;
  }
  return fallback;
}

/** Facts, the checklist and the recorded bid / no-bid decision. The card states no recommendation. */
function DecisionCard({
  tenderId,
  card,
  onChanged,
}: {
  tenderId: string;
  card: BidCardResponse;
  onChanged: () => void;
}) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [choice, setChoice] = useState<BidDecisionValue | null>(null);
  const [rationale, setRationale] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!choice || !rationale.trim()) {
      setError(fr ? "Saisissez la raison." : "Enter a reason.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await recordBidDecision(tenderId, { decision: choice, rationale: rationale.trim() }, crypto.randomUUID());
      setChoice(null);
      setRationale("");
      onChanged();
    } catch (err: unknown) {
      setError(errorText(err, fr));
    } finally {
      setSaving(false);
    }
  };

  const latest = card.latest_decision;
  return (
    <div data-testid="bid-decision-card" className="space-y-4">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted">{fr ? "Décision enregistrée" : "Recorded decision"}</dt>
          <dd className="mt-1 text-sm font-medium text-foreground" data-testid="bid-latest-decision">
            {latest ? (
              <>
                <StatusBadge code={latest.decision} tone="neutral" />
                <span className="mt-1 block text-xs text-muted [overflow-wrap:anywhere]">{latest.rationale}</span>
              </>
            ) : (
              <span>{fr ? "Aucune décision" : "No decision yet"}</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{fr ? "Sections non approuvées" : "Sections not approved"}</dt>
          <dd className="mt-1 text-sm font-medium tabular-nums text-right sm:text-left">{`${card.sections_unapproved} / ${card.sections_total}`}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{fr ? "Clauses non vérifiées" : "Unverified clauses"}</dt>
          <dd className="mt-1 text-sm font-medium tabular-nums text-right sm:text-left">{card.clauses_unverified}</dd>
        </div>
      </dl>

      <ul className="divide-y divide-border rounded-md border border-border" data-testid="bid-checklist">
        {card.checklist.map((item) => (
          <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
            <span className="min-w-0 [overflow-wrap:anywhere]">{item.label}</span>
            {item.done ? (
              <StatusBadge code="DONE" tone="success" />
            ) : (
              <StatusBadge code="OPEN" tone="caution" />
            )}
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" data-testid="bid-choose-bid" onClick={() => setChoice("BID")}>
          {fr ? "Offre" : "Bid"}
        </Button>
        <Button variant="secondary" data-testid="bid-choose-no-bid" onClick={() => setChoice("NO_BID")}>
          {fr ? "Pas d'offre" : "No bid"}
        </Button>
      </div>

      <Dialog
        open={choice !== null}
        onClose={() => setChoice(null)}
        title={choice === "BID" ? (fr ? "Enregistrer : offre" : "Record: bid") : (fr ? "Enregistrer : pas d'offre" : "Record: no bid")}
        description={fr ? "Décision humaine. La raison est conservée dans le journal." : "A human decision. The reason is kept in the audit log."}
        footer={
          <Button variant="primary" data-testid="bid-decision-confirm" loading={saving} onClick={() => void submit()}>
            {fr ? "Enregistrer la décision" : "Record decision"}
          </Button>
        }
        data-testid="bid-decision-dialog"
      >
        <Field label={fr ? "Raison" : "Reason"} error={error ?? undefined}>
          <Textarea data-testid="bid-decision-reason" rows={4} maxLength={2000} value={rationale} onChange={(e) => setRationale(e.target.value)} />
        </Field>
      </Dialog>
    </div>
  );
}

/** One titled list of clauses from the card. Each clause shows its citation and its stored verification status. */
function ClauseList({
  testId,
  title,
  purpose,
  clauses,
}: {
  testId: string;
  title: string;
  purpose: string;
  clauses: ClauseCardItem[];
}) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  return (
    <section aria-labelledby={`${testId}-heading`} className="space-y-2" data-testid={testId}>
      <div>
        <h3 id={`${testId}-heading`} className="text-sm font-semibold">{title}</h3>
        <p className="text-xs text-muted">{purpose}</p>
      </div>
      {clauses.length === 0 ? (
        <EmptyState
          title={fr ? "Aucune clause dans cette liste" : "No clauses in this list"}
          description={fr ? "Les clauses apparaissent une fois le document d'appel d'offres lu." : "Clauses appear once the tender document has been read."}
        />
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {clauses.map((clause, index) => (
            <li key={`${index}-${clause.clause_ref}`} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm">
              <div className="min-w-0 space-y-1">
                <span className="inline-block rounded-sm border border-border px-1.5 py-0.5 font-mono text-xs tabular-nums text-secondary">
                  {`${clause.clause_ref} · p.${clause.page}`}
                </span>
                <p className="[overflow-wrap:anywhere]">{clause.text}</p>
              </div>
              <StatusBadge code={clause.verification_status} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RfqSection({ tenderId, onQuoteRecorded }: { tenderId: string; onQuoteRecorded: () => void }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const suppliers = useTenderSuppliers(tenderId);
  const [rfqs, setRfqs] = useState<RfqItem[] | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [recordFor, setRecordFor] = useState<RfqItem | null>(null);
  const [form, setForm] = useState({
    unit: "",
    qty: "",
    currency: "",
    incoterm: "FOB" as Incoterm,
    validUntil: "",
    basis: "ESTIMATE" as QuoteBasis,
    quoteRef: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setRfqs(await listRfqs(tenderId));
    } catch {
      setRfqs([]);
    }
  }, [tenderId]);

  useEffect(() => {
    void load();
  }, [load]);

  const addRfq = async () => {
    if (!supplierId) return;
    setSaving(true);
    setError(null);
    try {
      await createRfq(tenderId, supplierId, crypto.randomUUID());
      setSupplierId("");
      await load();
    } catch (err: unknown) {
      setError(errorText(err, fr));
    } finally {
      setSaving(false);
    }
  };

  const submitQuote = async (event: FormEvent) => {
    event.preventDefault();
    if (!recordFor) return;
    if (!DECIMAL.test(form.unit) || !DECIMAL.test(form.qty) || !CURRENCY.test(form.currency) || !form.validUntil) {
      setError(fr ? "Vérifiez le prix, la quantité, la devise (3 lettres) et la validité." : "Check the price, quantity, currency (3 letters) and validity.");
      return;
    }
    const quoteRef = form.quoteRef.trim();
    if (form.basis === "CONFIRMED" && !quoteRef) {
      setError(fr ? "Une offre confirmée exige la référence de l'offre écrite du fournisseur." : "A confirmed quote needs the reference of the supplier's written quote.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await recordQuote(
        tenderId,
        {
          rfq_id: recordFor.id,
          unit_price: form.unit,
          quantity: form.qty,
          currency: form.currency,
          incoterm: form.incoterm,
          valid_until: form.validUntil,
          basis: form.basis,
          quote_ref: quoteRef || null,
        },
        crypto.randomUUID()
      );
      setRecordFor(null);
      setForm({ unit: "", qty: "", currency: "", incoterm: "FOB", validUntil: "", basis: "ESTIMATE", quoteRef: "" });
      onQuoteRecorded();
    } catch (err: unknown) {
      setError(apiMessage(err, errorText(err, fr)));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">
        {fr
          ? "Une demande de prix est seulement enregistrée ici. Rien n'est envoyé au fournisseur."
          : "A request for quotation is only recorded here. Nothing is sent to the supplier."}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={fr ? "Fournisseur" : "Supplier"} className="min-w-0 grow basis-56">
          <Select data-testid="rfq-supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">{fr ? "Choisir…" : "Choose…"}</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Button variant="secondary" data-testid="rfq-add" disabled={!supplierId} loading={saving} onClick={() => void addRfq()}>
          {fr ? "Enregistrer la demande" : "Record request"}
        </Button>
      </div>

      {rfqs === null ? (
        <Skeleton lines={2} className="h-10 w-full" />
      ) : rfqs.length === 0 ? (
        <EmptyState
          title={fr ? "Aucune demande de prix" : "No requests for quotation"}
          description={fr ? "Choisissez un fournisseur ci-dessus pour enregistrer une demande." : "Choose a supplier above to record a request."}
        />
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border" data-testid="rfq-list">
          {rfqs.map((rfq) => (
            <li key={rfq.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 [overflow-wrap:anywhere]">{rfq.legal_name}</span>
              <Button variant="ghost" size="sm" data-testid={`rfq-record-quote-${rfq.id}`} onClick={() => { setRecordFor(rfq); setError(null); }}>
                {fr ? "Saisir une offre" : "Record quote"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && !recordFor ? (
        <p role="alert" className="text-sm font-medium text-critical">{error}</p>
      ) : null}

      <Dialog
        open={recordFor !== null}
        onClose={() => setRecordFor(null)}
        title={fr ? "Saisir une offre" : "Record quote"}
        description={recordFor?.legal_name}
        data-testid="record-quote-dialog"
        footer={
          <Button type="submit" form="record-quote-form" variant="primary" data-testid="record-quote-submit" loading={saving}>
            {fr ? "Enregistrer l'offre" : "Record quote"}
          </Button>
        }
      >
        <form id="record-quote-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => void submitQuote(e)}>
          <Field label={fr ? "Prix unitaire" : "Unit price"} hint={fr ? "Jusqu'à 4 décimales." : "Up to 4 decimals."}>
            <Input data-testid="quote-unit" inputMode="decimal" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
          </Field>
          <Field label={fr ? "Quantité" : "Quantity"}>
            <Input data-testid="quote-qty" inputMode="decimal" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} />
          </Field>
          <Field label={fr ? "Devise" : "Currency"} hint={fr ? "Code ISO, ex. EUR." : "ISO code, e.g. EUR."}>
            <Input data-testid="quote-currency" maxLength={3} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="Incoterm">
            <Select data-testid="quote-incoterm" value={form.incoterm} onChange={(e) => setForm({ ...form, incoterm: e.target.value as Incoterm })}>
              {INCOTERMS.map((term) => (
                <option key={term} value={term}>{term}</option>
              ))}
            </Select>
          </Field>
          <Field label={fr ? "Valable jusqu'au" : "Valid until"}>
            <Input data-testid="quote-valid-until" type="date" value={form.validUntil} onChange={(e) => setForm({ ...form, validUntil: e.target.value })} />
          </Field>
          <Field label={fr ? "Base de l'offre" : "Basis"} hint={fr ? "Estimation tant que l'offre écrite n'est pas vérifiée." : "An estimate until the written quote is checked."}>
            <Select data-testid="quote-basis" value={form.basis} onChange={(e) => setForm({ ...form, basis: e.target.value as QuoteBasis })}>
              {BASES.map((basis) => (
                <option key={basis} value={basis}>{codeLabel(basis, locale)}</option>
              ))}
            </Select>
          </Field>
          <Field
            label={fr ? "Référence de l'offre" : "Quote reference"}
            hint={form.basis === "CONFIRMED" ? (fr ? "Obligatoire pour une offre confirmée." : "Required for a confirmed quote.") : (fr ? "Facultatif." : "Optional.")}
          >
            <Input data-testid="quote-ref" maxLength={120} value={form.quoteRef} onChange={(e) => setForm({ ...form, quoteRef: e.target.value })} />
          </Field>
          {error && recordFor ? (
            <p role="alert" className="text-sm font-medium text-critical sm:col-span-2">{error}</p>
          ) : null}
        </form>
      </Dialog>
    </div>
  );
}

/** Every quote recorded on the tender, newest first, with its basis and written reference. */
function QuoteRecords({ tenderId, refreshKey }: { tenderId: string; refreshKey: number }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [quotes, setQuotes] = useState<QuoteListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listQuotes(tenderId)
      .then((rows) => {
        if (active) {
          setQuotes(rows);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(apiMessage(err, fr ? "Impossible de charger les offres." : "Could not load the quotes."));
      });
    return () => {
      active = false;
    };
  }, [tenderId, refreshKey, fr]);

  if (error) return <p role="alert" className="text-sm font-medium text-critical">{error}</p>;
  if (quotes === null) return <Skeleton lines={3} />;
  if (quotes.length === 0) {
    return (
      <EmptyState
        title={fr ? "Aucune offre enregistrée" : "No quotes recorded yet"}
        description={fr ? "Enregistrez une offre à partir d'une demande de prix ci-dessus." : "Record a quote from a request for quotation above."}
      />
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid="quote-records-table">
        <caption className="sr-only">{fr ? "Offres enregistrées" : "Recorded quotes"}</caption>
        <thead className="text-left text-xs text-muted">
          <tr>
            <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Fournisseur" : "Supplier"}</th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">{fr ? "Prix unitaire" : "Unit price"}</th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">{fr ? "Quantité" : "Quantity"}</th>
            <th scope="col" className="py-2 pr-3 font-medium">Incoterm</th>
            <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Valable jusqu'au" : "Valid until"}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Base" : "Basis"}</th>
            <th scope="col" className="py-2 font-medium">{fr ? "Réf. offre" : "Quote ref"}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {quotes.map((quote) => (
            <tr key={quote.id} data-testid="quote-record-row">
              <td className="py-2 pr-3 [overflow-wrap:anywhere]">{quote.supplier_name}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{formatMoney(quote.unit_price, quote.currency, locale, { exact: true })}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{formatQty(quote.quantity, locale)}</td>
              <td className="py-2 pr-3 font-mono text-xs">{quote.incoterm}</td>
              <td className="py-2 pr-3 tabular-nums">{formatReadableDate(quote.valid_until, { dateOnly: true, timeZone: "UTC", locale })}</td>
              <td className="py-2 pr-3"><StatusBadge code={quote.basis} /></td>
              <td className="py-2 font-mono text-xs [overflow-wrap:anywhere]">{quote.quote_ref ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Quotes ranked as the API returns them, in one base currency. Rates are the user's own and are echoed back. */
function QuoteComparison({ tenderId }: { tenderId: string }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [base, setBase] = useState("EUR");
  const [rates, setRates] = useState<Record<string, string>>({});
  const [result, setResult] = useState<CompareQuotesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const run = async () => {
    if (!CURRENCY.test(base)) {
      setError(fr ? "Devise de base invalide." : "Invalid base currency.");
      return;
    }
    const cleaned: Record<string, string> = {};
    for (const [code, rate] of Object.entries(rates)) {
      if (code !== base && rate.trim()) cleaned[code] = rate.trim();
    }
    setLoading(true);
    setError(null);
    try {
      setResult(await compareQuotes(tenderId, base, cleaned));
    } catch (err: unknown) {
      setError(apiMessage(err, fr ? "Comparaison impossible." : "Could not compare the quotes."));
    } finally {
      setLoading(false);
    }
  };

  // Currencies with no rate yet get an input; the API says which quotes lack one.
  const currenciesNeedingRate = Array.from(
    new Set((result?.quotes ?? []).filter((q) => q.currency !== base && q.goods_value_base === null).map((q) => q.currency))
  );
  const rateFor = (currency: string): string | null => {
    if (currency === base) return "1";
    return result?.rates_used.find((r) => r.currency === currency)?.rate_to_base ?? null;
  };
  const userRates = (result?.rates_used ?? []).filter((r) => r.source === "USER_ENTERED");

  return (
    <div className="space-y-3" data-testid="quote-comparison">
      <div className="flex flex-wrap items-end gap-2">
        <Field label={fr ? "Devise de comparaison" : "Comparison currency"} className="w-40">
          <Input data-testid="compare-base" maxLength={3} value={base} onChange={(e) => setBase(e.target.value.toUpperCase())} />
        </Field>
        <Button variant="secondary" data-testid="compare-run" loading={loading} onClick={() => void run()}>
          {fr ? "Comparer" : "Compare"}
        </Button>
      </div>
      {currenciesNeedingRate.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {currenciesNeedingRate.map((code) => (
            <Field key={code} label={fr ? `Taux ${code} vers ${base}` : `${code} to ${base} rate`} hint={fr ? "Saisi par vous, jamais récupéré." : "Entered by you, never fetched."}>
              <Input
                data-testid={`compare-rate-${code}`}
                inputMode="decimal"
                value={rates[code] ?? ""}
                onChange={(e) => setRates({ ...rates, [code]: e.target.value })}
              />
            </Field>
          ))}
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm font-medium text-critical">{error}</p> : null}
      {result ? (
        result.quotes.length === 0 ? (
          <EmptyState
            title={fr ? "Rien à comparer" : "Nothing to compare"}
            description={fr ? "Enregistrez au moins une offre pour la comparer." : "Record at least one quote to compare."}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="quote-compare-table">
                <caption className="sr-only">{fr ? "Offres comparées" : "Compared quotes"}</caption>
                <thead className="text-left text-xs text-muted">
                  <tr>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">{fr ? "Rang" : "Rank"}</th>
                    <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Fournisseur" : "Supplier"}</th>
                    <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Devise d'offre" : "Quote currency"}</th>
                    <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Base" : "Basis"}</th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">{fr ? "Taux utilisé" : "Rate used"}</th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">{fr ? "Valeur des biens" : "Goods value"}</th>
                    <th scope="col" className="py-2 font-medium">{fr ? "Note" : "Note"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {result.quotes.map((q) => {
                    const rate = rateFor(q.currency);
                    return (
                      <tr key={q.quote_id} data-testid="quote-compare-row">
                        <td className="py-2 pr-3 text-right tabular-nums">{q.rank ?? "—"}</td>
                        <td className="py-2 pr-3 [overflow-wrap:anywhere]">{q.legal_name}</td>
                        <td className="py-2 pr-3 font-mono text-xs">{q.currency}</td>
                        <td className="py-2 pr-3"><StatusBadge code={q.basis} /></td>
                        <td className="py-2 pr-3 text-right tabular-nums">{rate === null ? "—" : formatQty(rate, locale)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{q.goods_value_base ? formatMoney(q.goods_value_base, base, locale, { exact: true }) : "—"}</td>
                        <td className="py-2 text-xs text-muted">{q.expired ? (fr ? "Offre expirée" : "Quote expired") : q.note}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted" data-testid="compare-rates-used">
              {userRates.length === 0
                ? fr
                  ? "Taux utilisés : aucun."
                  : "Rates used: none."
                : `${fr ? "Taux utilisés : " : "Rates used: "}${userRates
                    .map((r) => `1 ${r.currency} = ${formatQty(r.rate_to_base, locale)} ${base} (${fr ? "saisi par vous" : "entered by you"})`)
                    .join(" ; ")}`}
            </p>
            <p className="text-xs text-muted">{result.scope}</p>
          </>
        )
      ) : null}
    </div>
  );
}

function EnquiryReplyForm({ tenderId, onSaved }: { tenderId: string; onSaved: () => void }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [items, setItems] = useState<EnquiryDraftItem[] | null>(null);
  const [addenda, setAddenda] = useState<AddendumItem[]>([]);
  const [enquiryId, setEnquiryId] = useState("");
  const [reply, setReply] = useState("");
  const [addendumVersionId, setAddendumVersionId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    listEnquiryDrafts(tenderId)
      .then((res) => setItems(res.items))
      .catch(() => setItems([]));
    listAddenda(tenderId)
      .then(setAddenda)
      .catch(() => setAddenda([]));
  }, [tenderId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!enquiryId || !reply.trim()) {
      setError(fr ? "Choisissez une question et saisissez la réponse." : "Choose an enquiry and enter the reply.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await replyToEnquiry(
        tenderId,
        enquiryId,
        { official_reply: reply.trim(), addendum_version_id: addendumVersionId || null },
        crypto.randomUUID()
      );
      setReply("");
      setAddendumVersionId("");
      onSaved();
    } catch (err: unknown) {
      setError(apiMessage(err, fr ? "Enregistrement impossible. Réessayez." : "Could not save. Try again."));
    } finally {
      setSaving(false);
    }
  };

  if (items !== null && items.length === 0) {
    return (
      <EmptyState
        title={fr ? "Aucune question de l'acheteur" : "No buyer enquiries"}
        description={fr ? "Les questions à l'acheteur apparaissent ici une fois préparées." : "Buyer enquiries appear here once they are drafted."}
      />
    );
  }

  return (
    <form className="space-y-3" data-testid="enquiry-reply-form" onSubmit={(e) => void submit(e)}>
      <Field label={fr ? "Question de l'acheteur" : "Buyer enquiry"}>
        <Select data-testid="enquiry-select" value={enquiryId} onChange={(e) => setEnquiryId(e.target.value)}>
          <option value="">{fr ? "Choisir…" : "Choose…"}</option>
          {(items ?? []).map((item) => (
            <option key={item.id} value={item.id}>
              {(item.clause_ref ?? "") + " " + item.draft_question.slice(0, 80)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={fr ? "Réponse officielle" : "Official reply"}>
        <Textarea data-testid="enquiry-reply-text" rows={3} maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} />
      </Field>
      <Field label={fr ? "Additif lié (facultatif)" : "Linked addendum (optional)"}>
        <Select data-testid="enquiry-addendum" value={addendumVersionId} onChange={(e) => setAddendumVersionId(e.target.value)}>
          <option value="">{fr ? "Aucun" : "None"}</option>
          {addenda.map((addendum) => (
            <option key={addendum.version_id} value={addendum.version_id}>
              {[
                `${fr ? "Additif" : "Addendum"} ${addendum.version_number}`,
                addendum.addendum_ref,
                formatReadableDate(addendum.published_at, { dateOnly: true, locale }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </option>
          ))}
        </Select>
      </Field>
      {error ? <p role="alert" className="text-sm font-medium text-critical">{error}</p> : null}
      <Button type="submit" variant="secondary" data-testid="enquiry-reply-submit" loading={saving}>
        {fr ? "Enregistrer la réponse" : "Record reply"}
      </Button>
    </form>
  );
}

/** Bid file for one tender: clauses, decision card, RFQs, quotes, comparison, enquiry replies, draft skeleton. */
function extractErrorText(err: unknown, fr: boolean): string {
  const code =
    err instanceof BffHttpError && typeof err.detail === "object" && err.detail !== null && "code" in err.detail
      ? String((err.detail as { code: unknown }).code)
      : null;
  if (code === "NO_PASSAGES") {
    return fr
      ? "Ajoutez d'abord un document de l'appel d'offres : il n'y a pas de texte à lire."
      : "Upload a tender document first: there is no text to read.";
  }
  if (code === "AI_UNAVAILABLE") {
    return fr ? "Le service d'IA n'a pas répondu. Réessayez." : "The AI service did not answer. Try again.";
  }
  return fr ? "Une erreur est survenue. Réessayez." : "Something went wrong. Try again.";
}

function InputList({
  testId,
  title,
  purpose,
  items,
  sourceById,
  confirmingKey,
  onOpen,
  onConfirm,
}: {
  testId: string;
  title: string;
  purpose: string;
  items: BidInputItem[];
  sourceById: Map<string, AskSource>;
  confirmingKey: string | null;
  onOpen: (cited: { source: AskSource; quote: string }) => void;
  onConfirm: (item: BidInputItem) => void;
}) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  return (
    <section aria-labelledby={`${testId}-heading`} className="space-y-2" data-testid={testId}>
      <div>
        <h4 id={`${testId}-heading`} className="text-sm font-medium">{title}</h4>
        <p className="text-xs text-muted">{purpose}</p>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted">{fr ? "Rien trouvé dans les documents." : "Nothing found in the documents."}</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {items.map((item) => (
            <li key={item.item_key} data-testid="bid-input-item" className="space-y-2 px-3 py-2 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="min-w-0 [overflow-wrap:anywhere]">{item.text}</p>
                {item.verification_status === "CONFIRMED" ? (
                  <StatusBadge code="CONFIRMED" label={fr ? "Confirmée" : "Confirmed"} data-testid="bid-input-confirmed" />
                ) : (
                  <StatusBadge code="NEEDS_REVIEW" data-testid="bid-input-needs-review" />
                )}
              </div>
              {item.kind && item.date_text ? (
                <p className="text-xs text-muted" data-testid="bid-input-deadline">
                  {`${deadlineKindLabel(item.kind, fr)} · ${fr ? "date telle qu'écrite" : "date as written"} : ${item.date_text}`}
                </p>
              ) : null}
              <p className="text-xs text-muted">{aiWordingLabel(fr)}</p>
              {item.citations.map((citation) => {
                const source = sourceById.get(citation.chunk_id);
                if (!source) return null;
                return (
                  <div key={citation.chunk_id} className="flex flex-wrap items-start gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="bid-input-citation"
                      onClick={() => onOpen({ source, quote: citation.quote })}
                    >
                      {`[${citationLabel(source.page, source.clause_ref)}]`}
                    </Button>
                    <blockquote className="text-sm italic text-muted [overflow-wrap:anywhere]">{`"${citation.quote}"`}</blockquote>
                  </div>
                );
              })}
              {item.verification_status === "NEEDS_REVIEW" ? (
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="bid-input-confirm"
                  loading={confirmingKey === item.item_key}
                  onClick={() => onConfirm(item)}
                >
                  {fr ? "Confirmer cet élément" : "Confirm this item"}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Proposed bid inputs from the documents, shown beside the bid card. Nothing here feeds the card; each item needs a person. */
function AiSuggestedInputs({ tenderId }: { tenderId: string }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [data, setData] = useState<BidInputsResponse | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const [cited, setCited] = useState<{ source: AskSource; quote: string } | null>(null);

  useEffect(() => {
    getBidInputs(tenderId)
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setLoaded(true));
  }, [tenderId]);

  async function extract() {
    setBusy(true);
    setError(null);
    try {
      setData(await extractBidInputs(tenderId, crypto.randomUUID()));
    } catch (err) {
      setError(extractErrorText(err, fr));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(item: BidInputItem) {
    if (!data) return;
    setConfirmingKey(item.item_key);
    setError(null);
    try {
      const done = await confirmBidInputItem(tenderId, data.extraction_id, item.item_key, crypto.randomUUID());
      setData(withConfirmed(data, item.item_key, done.confirmed_by));
    } catch (err) {
      if (err instanceof BffHttpError && err.status === 409) {
        setData(await getBidInputs(tenderId).catch(() => data));
      }
      setError(fr ? "Confirmation impossible. Réessayez." : "Could not confirm. Try again.");
    } finally {
      setConfirmingKey(null);
    }
  }

  const sourceById = new Map((data?.sources ?? []).map((source) => [source.chunk_id, source]));
  const itemCount = data
    ? data.mandatory_conditions.length + data.evaluation_criteria.length + data.required_forms.length + data.deadlines.length
    : 0;

  return (
    <section aria-labelledby="ai-inputs-heading" className="space-y-3" data-testid="ai-inputs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="ai-inputs-heading" className="text-sm font-semibold">{fr ? "Suggestions de l'IA" : "AI-suggested inputs"}</h3>
            <AiDisclosureBadge verificationStatus="NEEDS_REVIEW" compact />
          </div>
          <p className="text-xs text-muted">
            {fr
              ? "Proposées à partir des documents téléversés. Elles n'alimentent pas le dossier d'offre : confirmez chaque élément."
              : "Proposed from the uploaded documents. They do not feed the bid file: confirm each item."}
          </p>
        </div>
        <Button variant="secondary" size="sm" data-testid="bid-inputs-extract" loading={busy} onClick={() => void extract()}>
          {fr ? "Extraire des documents" : "Extract from documents"}
        </Button>
      </div>

      {error ? <EmptyState tone="error" title={error} /> : null}
      {!loaded ? <Skeleton lines={2} /> : null}
      {loaded && data === null ? (
        <p className="text-sm text-muted" data-testid="bid-inputs-none">
          {fr ? "Aucune extraction pour l'instant." : "No extraction yet."}
        </p>
      ) : null}

      {data ? (
        <div className="space-y-4" data-testid="bid-inputs-result">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span>{`${data.kept_count} ${fr ? "retenue(s)" : "kept"}`}</span>
            {data.provider ? <span>{fr ? `Modèle : ${data.provider}` : `Model: ${data.provider}`}</span> : null}
          </div>
          {data.dropped_count > 0 ? (
            <p className="text-sm text-muted" data-testid="bid-inputs-dropped">
              {droppedText(data.dropped_count, fr)}
            </p>
          ) : null}
          {itemCount === 0 ? (
            <EmptyState
              title={fr ? "Rien trouvé dans les documents." : "Nothing found in the documents."}
              description={fr ? "Aucun passage ne soutient une condition, un critère, un formulaire ou une date." : "No passage supports a condition, criterion, form or date."}
            />
          ) : null}
          <InputList
            testId="ai-inputs-mandatory"
            title={fr ? "Conditions obligatoires" : "Mandatory conditions"}
            purpose={fr ? "Ce que l'acheteur exige du soumissionnaire." : "What the buyer requires of the bidder."}
            items={data.mandatory_conditions}
            sourceById={sourceById}
            confirmingKey={confirmingKey}
            onOpen={setCited}
            onConfirm={(item) => void confirm(item)}
          />
          <InputList
            testId="ai-inputs-evaluation"
            title={fr ? "Critères d'évaluation" : "Evaluation criteria"}
            purpose={fr ? "Comment les offres seront notées." : "How bids will be scored."}
            items={data.evaluation_criteria}
            sourceById={sourceById}
            confirmingKey={confirmingKey}
            onOpen={setCited}
            onConfirm={(item) => void confirm(item)}
          />
          <InputList
            testId="ai-inputs-forms"
            title={fr ? "Formulaires requis" : "Required forms"}
            purpose={fr ? "Formulaires, annexes et déclarations à remettre." : "Forms, annexes and declarations to submit."}
            items={data.required_forms}
            sourceById={sourceById}
            confirmingKey={confirmingKey}
            onOpen={setCited}
            onConfirm={(item) => void confirm(item)}
          />
          <InputList
            testId="ai-inputs-deadlines"
            title={fr ? "Dates et délais" : "Deadlines"}
            purpose={fr ? "Affichés tels qu'écrits dans le document. Aucune date n'est calculée." : "Shown as the document writes them. No date is calculated."}
            items={data.deadlines}
            sourceById={sourceById}
            confirmingKey={confirmingKey}
            onOpen={setCited}
            onConfirm={(item) => void confirm(item)}
          />
        </div>
      ) : null}

      <Drawer
        open={cited !== null}
        onClose={() => setCited(null)}
        title={cited ? `${cited.source.document_name} · ${citationLabel(cited.source.page, cited.source.clause_ref)}` : ""}
        data-testid="bid-input-source-drawer"
      >
        {cited ? (
          <p className="whitespace-pre-wrap text-sm leading-relaxed">
            {highlightSegments(cited.source.text, cited.quote).map((segment, i) =>
              segment.marked ? (
                <mark key={i} data-testid="bid-input-quote-mark" className="bg-caution/20">
                  {segment.text}
                </mark>
              ) : (
                <span key={i}>{segment.text}</span>
              )
            )}
          </p>
        ) : null}
      </Drawer>
    </section>
  );
}

export function BidFilePanel({ tenderId, refreshKey }: { tenderId: string; refreshKey: number }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [card, setCard] = useState<BidCardResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [quoteKey, setQuoteKey] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [draftLoading, setDraftLoading] = useState(false);
  const [replyKey, setReplyKey] = useState(0);

  const load = useCallback(async () => {
    try {
      setCard(await getBidCard(tenderId));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [tenderId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey, quoteKey, replyKey]);

  const showDraft = async () => {
    setDraftLoading(true);
    try {
      setDraft((await getBidDraft(tenderId)).text);
    } catch {
      setDraft(fr ? "Brouillon indisponible." : "Draft unavailable.");
    } finally {
      setDraftLoading(false);
    }
  };

  return (
    <Panel
      data-testid="bid-file-panel"
      title={fr ? "Dossier d'offre" : "Bid file"}
      description={
        fr
          ? "Exigences de l'appel d'offres, décision humaine, demandes de prix, comparaison et brouillon. Aucune recommandation n'est donnée."
          : "Tender requirements, human decision, requests for quotation, comparison and draft. No recommendation is given."
      }
    >
      {!card ? (
        loadFailed ? (
          <EmptyState tone="error" title={fr ? "Impossible de charger le dossier d'offre." : "Could not load the bid file."} />
        ) : (
          <Skeleton lines={4} />
        )
      ) : (
        <div className="space-y-6">
          <ClauseList
            testId="clauses-mandatory"
            title={fr ? "Conditions obligatoires" : "Mandatory conditions"}
            purpose={fr ? "Clauses où l'acheteur écrit « doit », « obligatoire » ou « exigé »." : "Clauses where the buyer writes shall, must, mandatory or required."}
            clauses={card.mandatory_conditions}
          />
          <ClauseList
            testId="clauses-evaluation"
            title={fr ? "Critères d'évaluation" : "Evaluation criteria"}
            purpose={fr ? "Clauses qui parlent de critères, de points ou de notation." : "Clauses that mention criteria, points or scoring."}
            clauses={card.evaluation_criteria}
          />
          <ClauseList
            testId="clauses-forms"
            title={fr ? "Formulaires requis" : "Required forms"}
            purpose={fr ? "Clauses qui citent un formulaire, une annexe ou une déclaration." : "Clauses that name a form, annex or declaration."}
            clauses={card.required_forms}
          />
          <ClauseList
            testId="clauses-other"
            title={fr ? "Autres exigences" : "Other requirements"}
            purpose={fr ? "Clauses sans mot-clé de rôle : à classer par vous." : "Clauses with no role wording: yours to classify."}
            clauses={card.other_requirements}
          />

          <AiSuggestedInputs tenderId={tenderId} />

          <section aria-labelledby="bid-decision-heading" className="space-y-3">
            <h3 id="bid-decision-heading" className="text-sm font-semibold">{fr ? "Offre ou pas d'offre" : "Bid or no bid"}</h3>
            <DecisionCard tenderId={tenderId} card={card} onChanged={() => void load()} />
          </section>

          <section aria-labelledby="rfq-heading" className="space-y-3">
            <h3 id="rfq-heading" className="text-sm font-semibold">{fr ? "Demandes de prix" : "Requests for quotation"}</h3>
            <RfqSection tenderId={tenderId} onQuoteRecorded={() => setQuoteKey((n) => n + 1)} />
          </section>

          <section aria-labelledby="quotes-heading" className="space-y-3">
            <h3 id="quotes-heading" className="text-sm font-semibold">{fr ? "Offres enregistrées" : "Recorded quotes"}</h3>
            <QuoteRecords tenderId={tenderId} refreshKey={quoteKey} />
          </section>

          <section aria-labelledby="compare-heading" className="space-y-3">
            <h3 id="compare-heading" className="text-sm font-semibold">{fr ? "Comparaison des offres" : "Quote comparison"}</h3>
            <QuoteComparison tenderId={tenderId} key={quoteKey} />
          </section>

          <section aria-labelledby="enquiry-reply-heading" className="space-y-3">
            <h3 id="enquiry-reply-heading" className="text-sm font-semibold">{fr ? "Réponse à une question" : "Enquiry reply"}</h3>
            <EnquiryReplyForm tenderId={tenderId} onSaved={() => setReplyKey((n) => n + 1)} />
          </section>

          <section aria-labelledby="draft-heading" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="draft-heading" className="text-sm font-semibold">{fr ? "Squelette du dossier" : "Draft skeleton"}</h3>
              <StatusBadge code="DRAFT" tone="neutral" />
            </div>
            {draft === null ? (
              <Button variant="secondary" size="sm" data-testid="draft-show" loading={draftLoading} onClick={() => void showDraft()}>
                {fr ? "Afficher le squelette" : "Show skeleton"}
              </Button>
            ) : (
              <pre data-testid="draft-text" className="whitespace-pre-wrap rounded-md border border-border bg-surface-raised p-3 text-xs [overflow-wrap:anywhere]">
                {draft}
              </pre>
            )}
          </section>
        </div>
      )}
    </Panel>
  );
}
