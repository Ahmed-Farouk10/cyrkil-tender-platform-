"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import { getBidReadiness } from "@/lib/bffClient";
import { formatBuyerDeadline } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type { DeadlineSummaryDTO, TenderSummaryItem } from "@/lib/types";

// shortcut: the list API has no deadline, so it is read per tender, one request at a time to stay
// under the shared rate limit; add the deadline fields to GET /tenders when the list outgrows this.
const DEADLINE_LIMIT = 25;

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
  const [deadlines, setDeadlines] = useState<Record<string, DeadlineSummaryDTO | null>>({});

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      for (const { id } of (tenders ?? []).slice(0, DEADLINE_LIMIT)) {
        const deadline = await getBidReadiness(id, timeZone)
          .then((res) => res.deadline_summary)
          .catch(() => null); // shown as "unavailable" on that row
        if (cancelled) return;
        setDeadlines((prev) => ({ ...prev, [id]: deadline }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tenders]);

  const deadlineCell = (id: string, index: number) => {
    if (index >= DEADLINE_LIMIT) return fr ? "Voir le dossier" : "Open to see";
    const dl = deadlines[id];
    if (dl === undefined) return <span className="skeleton inline-block h-3 w-24" />;
    if (dl === null) return fr ? "Indisponible" : "Unavailable";
    if (!dl.closing_at_utc) return fr ? "Voir l'avis officiel" : "See official notice";
    return (
      <>
        {formatBuyerDeadline(dl, locale)}
        <span className="block text-[11px] text-muted">
          {dl.buyer_timezone ?? (fr ? "Fuseau non publié" : "Time zone not published")}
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

      {tenders === null ? (
        failed ? null : (
          <div className="glass-panel space-y-3 rounded-xl p-5">
            <div className="skeleton h-12 w-full" />
            <div className="skeleton h-12 w-full" />
          </div>
        )
      ) : tenders.length === 0 ? (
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
          {tenders.map((tender, index) => (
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
                {deadlineCell(tender.id, index)}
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
