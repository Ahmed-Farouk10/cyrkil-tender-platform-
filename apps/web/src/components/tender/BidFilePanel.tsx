"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useTenderSuppliers } from "@/components/sourcing/useTenderSuppliers";
import { Button, Dialog, EmptyState, Field, Input, Panel, Select, StatusBadge, Textarea } from "@/components/ui";
import {
  BffHttpError,
  compareQuotes,
  createRfq,
  getBidCard,
  getBidDraft,
  listEnquiryDrafts,
  listRfqs,
  recordBidDecision,
  recordQuote,
  replyToEnquiry,
} from "@/lib/bffClient";
import { formatMoney } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type {
  BidCardResponse,
  BidDecisionValue,
  CompareQuotesResponse,
  EnquiryDraftItem,
  Incoterm,
  RfqItem,
} from "@/lib/types";

const INCOTERMS: Incoterm[] = ["EXW", "FOB", "CIF", "CIP", "DAP", "DDP"];
const CURRENCY = /^[A-Z]{3}$/;
const DECIMAL = /^\d+(\.\d{1,4})?$/;

function errorText(err: unknown, fr: boolean): string {
  if (err instanceof BffHttpError && err.status === 403) {
    return fr ? "Seul le signataire autorisé peut effectuer cette action." : "Only the authorised signatory can do this.";
  }
  return fr ? "Enregistrement impossible. Réessayez." : "Could not save. Try again.";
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
                <StatusBadge
                  code={latest.decision}
                  tone="neutral"
                  label={latest.decision === "BID" ? (fr ? "Offre" : "Bid") : fr ? "Pas d'offre" : "No bid"}
                />
                <span className="mt-1 block text-xs text-muted [overflow-wrap:anywhere]">{latest.rationale}</span>
              </>
            ) : (
              <span>{fr ? "Aucune décision" : "No decision yet"}</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{fr ? "Sections non approuvées" : "Sections not approved"}</dt>
          <dd className="mt-1 text-sm font-medium tabular-nums">{`${card.sections_unapproved} / ${card.sections_total}`}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{fr ? "Clauses non vérifiées" : "Unverified clauses"}</dt>
          <dd className="mt-1 text-sm font-medium tabular-nums">{card.clauses_unverified}</dd>
        </div>
      </dl>

      <ul className="divide-y divide-border rounded-md border border-border" data-testid="bid-checklist">
        {card.checklist.map((item) => (
          <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
            <span className="min-w-0 [overflow-wrap:anywhere]">{item.label}</span>
            {item.done ? (
              <StatusBadge code="VERIFIED" label={fr ? "Fait" : "Done"} />
            ) : (
              <StatusBadge code="NEEDS_REVIEW" label={fr ? "À revoir" : "Needs review"} />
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

function RfqSection({ tenderId, onQuoteRecorded }: { tenderId: string; onQuoteRecorded: () => void }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const suppliers = useTenderSuppliers(tenderId);
  const [rfqs, setRfqs] = useState<RfqItem[] | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [recordFor, setRecordFor] = useState<RfqItem | null>(null);
  const [form, setForm] = useState({ unit: "", qty: "", currency: "", incoterm: "FOB" as Incoterm, validUntil: "" });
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
        },
        crypto.randomUUID()
      );
      setRecordFor(null);
      onQuoteRecorded();
    } catch (err: unknown) {
      setError(errorText(err, fr));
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

      {rfqs === null ? null : rfqs.length === 0 ? (
        <EmptyState title={fr ? "Aucune demande de prix" : "No requests for quotation"} />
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
          {error && recordFor ? (
            <p role="alert" className="text-sm font-medium text-critical sm:col-span-2">{error}</p>
          ) : null}
        </form>
      </Dialog>
    </div>
  );
}

/** Quotes ranked as the API returns them, in one base currency. Rates are the user's own. */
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
    } catch {
      setError(fr ? "Comparaison impossible." : "Could not compare the quotes.");
    } finally {
      setLoading(false);
    }
  };

  // Currencies with no rate yet get an input; the API says which quotes lack one.
  const currenciesNeedingRate = Array.from(
    new Set((result?.quotes ?? []).filter((q) => q.currency !== base && q.goods_value_base === null).map((q) => q.currency))
  );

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
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="quote-compare-table">
              <caption className="sr-only">{fr ? "Offres comparées" : "Compared quotes"}</caption>
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Rang" : "Rank"}</th>
                  <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Fournisseur" : "Supplier"}</th>
                  <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Devise d'offre" : "Quote currency"}</th>
                  <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Taux utilisé" : "Rate used"}</th>
                  <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Valeur des biens" : "Goods value"}</th>
                  <th scope="col" className="py-2 font-medium">{fr ? "Note" : "Note"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {result.quotes.map((q) => (
                  <tr key={q.quote_id} data-testid="quote-compare-row">
                    <td className="py-2 pr-3 tabular-nums">{q.rank ?? "—"}</td>
                    <td className="py-2 pr-3 [overflow-wrap:anywhere]">{q.legal_name}</td>
                    <td className="py-2 pr-3 font-mono">{q.currency}</td>
                    <td className="py-2 pr-3 tabular-nums">{q.currency === base ? "1" : rates[q.currency] || "—"}</td>
                    <td className="py-2 pr-3 tabular-nums">{q.goods_value_base ? formatMoney(q.goods_value_base, base, locale, { exact: true }) : "—"}</td>
                    <td className="py-2 text-xs text-muted">{q.expired ? (fr ? "Offre expirée" : "Quote expired") : q.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">{result.scope}</p>
        </>
      ) : null}
    </div>
  );
}

function EnquiryReplyForm({ tenderId, onSaved }: { tenderId: string; onSaved: () => void }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [items, setItems] = useState<EnquiryDraftItem[] | null>(null);
  const [enquiryId, setEnquiryId] = useState("");
  const [reply, setReply] = useState("");
  const [addendumId, setAddendumId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    listEnquiryDrafts(tenderId)
      .then((res) => setItems(res.items))
      .catch(() => setItems([]));
  }, [tenderId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!enquiryId || !reply.trim()) {
      setError(fr ? "Choisissez une question et saisissez la réponse." : "Choose an enquiry and enter the reply.");
      return;
    }
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (addendumId && !uuid.test(addendumId.trim())) {
      setError(fr ? "Identifiant d'addendum invalide." : "Invalid addendum identifier.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await replyToEnquiry(
        tenderId,
        enquiryId,
        { official_reply: reply.trim(), addendum_version_id: addendumId.trim() || null },
        crypto.randomUUID()
      );
      setReply("");
      setAddendumId("");
      onSaved();
    } catch {
      setError(fr ? "Enregistrement impossible. Réessayez." : "Could not save. Try again.");
    } finally {
      setSaving(false);
    }
  };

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
      <Field label={fr ? "Addendum lié (facultatif)" : "Linked addendum (optional)"} hint={fr ? "Identifiant de version d'addendum." : "Addendum version identifier."}>
        <Input data-testid="enquiry-addendum" value={addendumId} onChange={(e) => setAddendumId(e.target.value)} />
      </Field>
      {error ? <p role="alert" className="text-sm font-medium text-critical">{error}</p> : null}
      <Button type="submit" variant="secondary" data-testid="enquiry-reply-submit" loading={saving}>
        {fr ? "Enregistrer la réponse" : "Record reply"}
      </Button>
    </form>
  );
}

/** Bid file for one tender: decision card, RFQs, quote comparison, enquiry replies, draft skeleton. */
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
          ? "Décision humaine, demandes de prix, comparaison et brouillon. Aucune recommandation n'est donnée."
          : "Human decision, requests for quotation, comparison and draft. No recommendation is given."
      }
    >
      {!card ? (
        <p className="text-sm text-muted">
          {loadFailed ? (fr ? "Impossible de charger le dossier d'offre." : "Could not load the bid file.") : fr ? "Chargement…" : "Loading…"}
        </p>
      ) : (
        <div className="space-y-6">
          <section aria-labelledby="bid-decision-heading" className="space-y-3">
            <h3 id="bid-decision-heading" className="text-sm font-semibold">{fr ? "Offre ou pas d'offre" : "Bid or no bid"}</h3>
            <DecisionCard tenderId={tenderId} card={card} onChanged={() => void load()} />
          </section>

          <section aria-labelledby="rfq-heading" className="space-y-3">
            <h3 id="rfq-heading" className="text-sm font-semibold">{fr ? "Demandes de prix" : "Requests for quotation"}</h3>
            <RfqSection tenderId={tenderId} onQuoteRecorded={() => setQuoteKey((n) => n + 1)} />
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
