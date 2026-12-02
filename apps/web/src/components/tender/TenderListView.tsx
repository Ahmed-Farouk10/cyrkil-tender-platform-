"use client";

import { useMemo } from "react";
import { ArrowRight, Search } from "lucide-react";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type { TenderSummaryItem } from "@/lib/types";

interface TenderListViewProps {
  /** null while loading */
  tenders: TenderSummaryItem[] | null;
  failed: boolean;
  onOpen: (tenderId: string) => void;
  onSearch: () => void;
}

export function TenderListView({ tenders, failed, onOpen, onSearch }: TenderListViewProps) {
  const { locale } = useI18n();
  const fr = locale === "fr";

  const sortedTenders = useMemo(() => {
    if (!tenders) return null;
    const now = Date.now();
    // Open tenders by nearest deadline, then closed ones (most recent first), then no deadline.
    const rank = (t: TenderSummaryItem): [number, number] => {
      const ts = t.closing_at_utc ? Date.parse(t.closing_at_utc) : Number.NaN;
      if (!Number.isFinite(ts)) return [2, 0];
      return ts >= now ? [0, ts] : [1, -ts];
    };
    return [...tenders].sort((a, b) => {
      const [ga, va] = rank(a);
      const [gb, vb] = rank(b);
      return ga - gb || va - vb;
    });
  }, [tenders]);

  const deadlineCell = (tender: TenderSummaryItem) => {
    if (!tender.closing_at_utc) {
      return (
        <span className="text-muted">
          {fr ? "Non publiée" : "Not published"}
        </span>
      );
    }
    if (!tender.closing_time_published) {
      return (
        <>
          {formatReadableDate(tender.closing_at_utc, {
            timeZone: tender.buyer_timezone ?? "UTC",
            dateOnly: true,
            locale,
          })}
          <span className="block text-[11px] text-muted">
            {fr ? "Heure non publiée" : "Time not published"}
          </span>
        </>
      );
    }
    return (
      <>
        {formatReadableDate(tender.closing_at_utc, {
          timeZone: tender.buyer_timezone ?? "UTC",
          dateOnly: false,
          locale,
        })}
        <span className="block text-[11px] text-muted">
          {tender.buyer_timezone ?? (fr ? "Fuseau non publié" : "Time zone not published")}
        </span>
      </>
    );
  };

  return (
    <div className="space-y-4" data-testid="tender-list-view">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {fr ? "Appels d'offres" : "Tenders"}
          </h1>
          <p className="mt-1 text-xs text-muted">
            {fr
              ? "Ouvrez un dossier pour décider d'y répondre, chiffrer et faire approuver."
              : "Open a tender to decide whether to bid, price it and get it approved."}
          </p>
        </div>
        <button
          type="button"
          onClick={onSearch}
          className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
        >
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          {fr ? "Trouver d'autres appels d'offres" : "Find more tenders"}
        </button>
      </div>

      {sortedTenders === null ? (
        failed ? null : (
          <div className="glass-panel space-y-3 rounded-xl p-5">
            <div className="skeleton h-12 w-full" />
            <div className="skeleton h-12 w-full" />
          </div>
        )
      ) : sortedTenders.length === 0 ? (
        <div className="glass-panel rounded-xl p-8 text-center">
          <p className="text-sm text-secondary">
            {fr
              ? "Aucun appel d'offres suivi pour l'instant. Cherchez-en un et importez-le."
              : "No tenders tracked yet. Search for one and import it."}
          </p>
          <button type="button" onClick={onSearch} className="btn-cta mt-4 px-4 py-2 text-xs">
            {fr ? "Rechercher des appels d'offres" : "Search tenders"}
          </button>
        </div>
      ) : (
        <ul className="glass-panel divide-y divide-border rounded-xl">
          {sortedTenders.map((tender) => (
            <li
              key={tender.id}
              data-testid={`tender-row-${tender.external_ref}`}
              className="grid gap-3 p-4 md:grid-cols-[minmax(0,1fr)_10rem_8rem_auto] md:items-center md:gap-4"
            >
              <div className="min-w-0">
                <h2 className="line-clamp-2 text-sm font-semibold leading-snug text-foreground">
                  {tender.title}
                </h2>
                <p className="mt-1 truncate text-xs text-muted">
                  {tender.buyer_name} · {tender.buyer_country} ·{" "}
                  <span className="font-mono">{tender.external_ref}</span>
                </p>
                <span
                  className={`mt-1.5 inline-block rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                    tender.is_simulated_seed
                      ? "border-premium/35 bg-premium/10 text-premium"
                      : "border-border bg-surface-raised text-secondary"
                  }`}
                >
                  {tender.is_simulated_seed
                    ? "SIMULATED TRIAL SEED"
                    : tender.source_portal.replace(/_/g, " ")}
                </span>
              </div>
              <div className="text-xs tabular-nums text-foreground">
                <span className="block text-[11px] text-muted">{fr ? "Clôture" : "Deadline"}</span>
                {deadlineCell(tender)}
              </div>
              <div className="text-xs text-foreground" title={tender.status}>
                <span className="block text-[11px] text-muted">{fr ? "Statut" : "Status"}</span>
                {codeLabel(tender.status, locale)}
              </div>
              <button
                type="button"
                onClick={() => onOpen(tender.id)}
                aria-label={`${fr ? "Ouvrir" : "Open"} ${tender.title}`}
                className="btn-cta inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs"
              >
                {fr ? "Ouvrir" : "Open"}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
