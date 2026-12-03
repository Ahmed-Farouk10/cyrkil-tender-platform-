"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { ExternalTextLink } from "@/components/tender/NoticeFacts";
import { calendarDay, portalName } from "@/components/tender/lifecycle";
import { Button, EmptyState, Input, Panel, Skeleton, StatusBadge } from "@/components/ui";
import { getImportMarkets, searchLivePortals, searchProduct } from "@/lib/bffClient";
import type { ImportMarketsResponse } from "@/lib/comtrade";
import { formatMoney, formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { sectorById } from "@/lib/sectors";
import type { LivePortalSearchResponse, ProductSearchResponse } from "@/lib/types";

const EXAMPLES = { en: ["8413.70", "fertiliser", "pump"], fr: ["8413.70", "engrais", "pompe"] };

/** undefined = loading, null = the request failed, "skipped" = nothing to ask for. */
type Block<T> = T | null | undefined | "skipped";

/** One product name or HS code: who asks for it, who supplies it, which markets import it. */
export function ProductSearchPanel() {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [input, setInput] = useState("");
  const [asked, setAsked] = useState(false);
  const [records, setRecords] = useState<Block<ProductSearchResponse>>(undefined);
  const [live, setLive] = useState<Block<LivePortalSearchResponse>>(undefined);
  const [markets, setMarkets] = useState<Block<ImportMarketsResponse>>(undefined);
  const seq = useRef(0);

  const run = async (value: string) => {
    const q = value.trim();
    if (q.length < 2) return;
    const mine = ++seq.current;
    const current = () => mine === seq.current;
    setAsked(true);
    setRecords(undefined);
    setLive(undefined);
    setMarkets(undefined);

    const found = await searchProduct(q).catch(() => null);
    if (!current()) return;
    setRecords(found);
    const sector = sectorById(found?.sector_id ?? "");
    // A typed HS code goes to Comtrade as is; a name only when its sector is exactly one HS heading.
    const hs = found?.hs_code ?? (sector?.hs.length === 1 ? sector.hs[0] : null);
    void (sector ? searchLivePortals("all", "ALL", 8, { sector: sector.id }) : Promise.resolve("skipped" as const))
      .catch(() => null)
      .then((res) => current() && setLive(res));
    void (hs ? getImportMarkets(hs) : Promise.resolve(found ? ("skipped" as const) : null))
      .catch(() => null)
      .then((res) => current() && setMarkets(res));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(input);
  };

  const date = (iso: string) => formatReadableDate(iso, { dateOnly: true, timeZone: "UTC", locale });
  const countryNames = new Intl.DisplayNames([locale], { type: "region" });
  const countryName = (code: string) => (/^[A-Z]{2}$/.test(code) ? countryNames.of(code) ?? code : code);
  const sector = records && records !== "skipped" ? sectorById(records.sector_id ?? "") : undefined;
  const note = (text: ReactNode) => <p className="px-4 py-3 text-sm text-muted sm:px-6">{text}</p>;
  const failed = (text: string) => (
    <p role="alert" className="px-4 py-3 text-sm text-critical sm:px-6">
      {text}
    </p>
  );
  const loading = (
    <div className="p-4 sm:p-6">
      <Skeleton lines={3} className="h-5 w-full" />
    </div>
  );
  const source = (text: string) => <p className="border-t border-border px-4 py-2 text-xs text-muted sm:px-6">{text}</p>;
  const matchedOn = { HS: fr ? "code SH" : "HS code", CPV: fr ? "secteur CPV" : "CPV sector", TEXT: fr ? "texte" : "text" };

  return (
    <div className="space-y-4" data-testid="product-search">
      <Panel>
        <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1">
            <Input
              type="search"
              autoFocus
              aria-label={fr ? "Produit ou code SH" : "Product or HS code"}
              placeholder={fr ? "Un produit ou un code SH, ex. 8413.70" : "A product or an HS code, e.g. 8413.70"}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              data-testid="product-input"
            />
          </div>
          <Button type="submit" variant="primary" data-testid="product-search-btn">
            {fr ? "Rechercher" : "Search"}
          </Button>
        </form>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted">{fr ? "Exemples :" : "Examples:"}</span>
          {EXAMPLES[locale].map((term) => (
            <Button
              key={term}
              size="sm"
              onClick={() => {
                setInput(term);
                void run(term);
              }}
            >
              {term}
            </Button>
          ))}
        </div>
        {records && records !== "skipped" ? (
          <p className="mt-3 text-sm text-secondary" data-testid="product-reading">
            {records.hs_code ? `${fr ? "Code SH" : "HS code"} ${records.hs_code}` : `${fr ? "Produit" : "Product"} "${records.query}"`}
            {" · "}
            {sector ? `${fr ? "Secteur" : "Sector"}: ${sector[locale]}` : fr ? "Aucun secteur reconnu" : "No sector recognised"}
          </p>
        ) : null}
      </Panel>

      {!asked ? null : records === null ? (
        <Panel>
          <EmptyState
            tone="error"
            title={fr ? "La recherche produit a échoué" : "The product search failed"}
            description={fr ? "Vérifiez la saisie et réessayez." : "Check the entry and try again."}
            action={<Button onClick={() => void run(input)}>{fr ? "Réessayer" : "Retry"}</Button>}
          />
        </Panel>
      ) : (
        <>
          <Panel flush title={fr ? "Qui le demande" : "Who is asking for it"} data-testid="product-demand">
            {records === undefined || records === "skipped" ? (
              loading
            ) : (
              <>
                {records.tenders.length === 0 ? note(fr ? "Aucun appel d'offres importé ne correspond." : "No imported tender matches.") : null}
                <ul className="divide-y divide-border">
                  {records.tenders.map((t) => (
                    <li key={t.id} className="px-4 py-3 sm:px-6 [overflow-wrap:anywhere]">
                      <p className="text-sm font-semibold text-foreground">{t.title}</p>
                      <p className="mt-1 text-xs text-secondary">
                        {t.buyer_name} · {countryName(t.buyer_country)}
                        {t.closing_at_utc ? ` · ${fr ? "Date limite" : "Deadline"} ${date(t.closing_at_utc)}` : ""}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                        <span className="font-mono">{t.external_ref}</span>
                        <span>
                          {fr ? "Correspondance" : "Matched on"}: {t.matched_on.map((m) => matchedOn[m]).join(", ")}
                        </span>
                        <StatusBadge code={t.notice_status} />
                        {t.is_simulated_seed ? <StatusBadge code="SIMULATED_TRIAL_SEED" /> : null}
                        {t.official_source_url ? (
                          <ExternalTextLink href={t.official_source_url}>{fr ? "Avis officiel" : "Official notice"}</ExternalTextLink>
                        ) : null}
                      </p>
                    </li>
                  ))}
                </ul>
                {source(
                  fr
                    ? `Source : vos appels d'offres importés (lignes de bordereau), au ${date(records.as_of)}.`
                    : `Source: your imported tenders (bill of quantities lines), as of ${date(records.as_of)}.`
                )}
              </>
            )}
            <div className="border-t border-border">
              <h3 className="px-4 pt-3 text-sm font-semibold text-foreground sm:px-6">{fr ? "Avis publics du secteur" : "Public notices in the sector"}</h3>
              {live === undefined ? (
                loading
              ) : live === "skipped" ? (
                note(fr ? "Aucun secteur reconnu : les portails n'ont pas été interrogés." : "No sector recognised, so the portals were not searched.")
              ) : live === null ? (
                failed(fr ? "Les portails n'ont pas répondu." : "The portals did not answer.")
              ) : (
                <>
                  {live.items.length === 0 ? note(fr ? "Aucun avis renvoyé." : "No notice returned.") : null}
                  <ul className="divide-y divide-border">
                    {live.items.map((n) => (
                      <li key={n.id} className="px-4 py-3 sm:px-6 [overflow-wrap:anywhere]">
                        <p className="text-sm font-medium text-foreground">{n.title}</p>
                        <p className="mt-1 text-xs text-secondary">
                          {n.buyer_name} · {countryName(n.country)}
                          {n.deadline ? ` · ${fr ? "Date limite" : "Deadline"} ${date(calendarDay(n.deadline))}` : ""}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                          <span>
                            {portalName(n.portal)} · <span className="font-mono">{n.external_ref}</span>
                          </span>
                          <ExternalTextLink href={n.official_url}>{fr ? "Avis officiel" : "Official notice"}</ExternalTextLink>
                        </p>
                      </li>
                    ))}
                  </ul>
                  {source(
                    `${fr ? "Source : portails officiels" : "Source: official portals"} (${
                      (Object.entries(live.sources) as Array<[string, string]>)
                        .filter(([, status]) => status !== "skipped")
                        .map(([key, status]) => `${key === "worldbank" ? "World Bank" : key.toUpperCase()}${status === "ok" ? "" : fr ? " indisponible" : " unavailable"}`)
                        .join(", ")
                    }), ${fr ? "consultés le" : "checked"} ${date(live.checked_at_utc)}.`
                  )}
                </>
              )}
            </div>
          </Panel>

          <Panel flush title={fr ? "Qui le fournit" : "Who supplies it"} data-testid="product-supply">
            {records === undefined || records === "skipped" ? (
              loading
            ) : (
              <>
                {records.suppliers.length === 0
                  ? note(fr ? "Aucun fournisseur enregistré pour ce code." : "No supplier is recorded against this product.")
                  : null}
                <ul className="divide-y divide-border">
                  {records.suppliers.map((s) => (
                    <li key={s.id} className="px-4 py-3 sm:px-6 [overflow-wrap:anywhere]">
                      <p className="text-sm font-semibold text-foreground">{s.legal_name}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                        <span>{countryName(s.origin_country)}</span>
                        <span>
                          {fr ? "SH" : "HS"} {s.hs_codes.join(", ")}
                        </span>
                        <StatusBadge code={s.sanctions_screening_status} />
                        {s.is_simulated_seed ? <StatusBadge code="SIMULATED_TRIAL_SEED" /> : null}
                      </p>
                    </li>
                  ))}
                </ul>
                {source(
                  fr
                    ? `Source : fournisseurs évalués dans la plateforme, au ${date(records.as_of)}.`
                    : `Source: suppliers evaluated in the platform, as of ${date(records.as_of)}.`
                )}
              </>
            )}
          </Panel>

          <Panel flush title={fr ? "Quels marchés l'importent" : "Which markets import it"} data-testid="product-markets">
            {markets === undefined ? (
              loading
            ) : markets === "skipped" ? (
              note(fr ? "Saisissez un code SH pour voir les importations." : "Enter an HS code to see import figures.")
            ) : markets === null || markets.status === "error" ? (
              failed(fr ? "UN Comtrade n'a pas répondu. Relancez la recherche." : "UN Comtrade did not answer. Search again.")
            ) : markets.status === "no_data" ? (
              note(
                fr
                  ? `UN Comtrade ne publie aucune importation pour le code SH ${markets.hs_code} sur les deux dernières années.`
                  : `UN Comtrade publishes no imports for HS ${markets.hs_code} in the last two years.`
              )
            ) : (
              <>
                {note(`${fr ? "SH" : "HS"} ${markets.hs_code}${markets.hs_description ? ` · ${markets.hs_description}` : ""}`)}
                <ol className="divide-y divide-border border-t border-border">
                  {markets.items.map((m) => (
                    <li key={m.country_iso3 || m.name} className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-2 text-sm sm:px-6">
                      <span className="text-foreground">{m.name}</span>
                      <span className="text-secondary tabular-nums">{formatMoney(m.value_usd, "USD", locale)}</span>
                    </li>
                  ))}
                </ol>
                {source(
                  fr
                    ? `Source : UN Comtrade (API publique), importations depuis le monde en ${markets.year}, ${markets.reporting_countries} pays déclarants à ce jour, consulté le ${date(markets.retrieved_at_utc)}.`
                    : `Source: UN Comtrade public API, imports from the world in ${markets.year}, ${markets.reporting_countries} countries reporting so far, retrieved ${date(markets.retrieved_at_utc)}.`
                )}
              </>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
