"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button, EmptyState, Field, Input, Panel, Skeleton } from "@/components/ui";
import { getMarketShare } from "@/lib/bffClient";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { MarketShareResponse } from "@/lib/types";

const TOP_WINNERS = 10;

interface Filters {
  buyer: string;
  cpvDivision: string;
  country: string;
  from: string;
  to: string;
}

const NO_FILTERS: Filters = { buyer: "", cpvDivision: "", country: "", from: "", to: "" };

/** An exact share from core-api (0 to 1, as a string) shown as a percentage with one decimal. */
function percent(share: string): string {
  return `${(Number(share) * 100).toFixed(1)}%`;
}

/** Competitor share of imported official awards. Each currency is its own line; values are never added together. */
export function MarketShareChart() {
  const { t, locale } = useI18n();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [data, setData] = useState<MarketShareResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  function load(next: Filters) {
    setLoading(true);
    setFailed(false);
    getMarketShare({
      buyer: next.buyer,
      cpvDivision: next.cpvDivision,
      country: next.country,
      from: next.from,
      to: next.to,
    })
      .then(setData)
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load(NO_FILTERS);
    // The first load shows the whole imported register; later loads run from the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    load(filters);
  }

  function scopeLine(d: MarketShareResponse): string {
    const { from, to, record_count: records } = d.scope;
    const period =
      from && to
        ? `${formatReadableDate(from, { locale, dateOnly: true })} – ${formatReadableDate(to, { locale, dateOnly: true })}`
        : t("market.share.allDates");
    return `${t("market.share.scopeLead")}, ${period}, ${records} ${t("market.share.records")}.`;
  }

  return (
    <Panel data-testid="market-share-panel" title={t("market.share.title")} description={t("market.share.heading")}>
      <form onSubmit={submit} className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label={t("market.share.buyer")}>
          <Input value={filters.buyer} onChange={(e) => setFilters({ ...filters, buyer: e.target.value })} />
        </Field>
        <Field label={t("market.share.cpv")}>
          <Input inputMode="numeric" maxLength={2} value={filters.cpvDivision} onChange={(e) => setFilters({ ...filters, cpvDivision: e.target.value })} />
        </Field>
        <Field label={t("market.share.country")}>
          <Input maxLength={2} value={filters.country} onChange={(e) => setFilters({ ...filters, country: e.target.value })} />
        </Field>
        <Field label={t("market.share.from")}>
          <Input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        </Field>
        <Field label={t("market.share.to")}>
          <Input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        </Field>
        <div className="sm:col-span-2 lg:col-span-5">
          <Button type="submit" size="sm" loading={loading} data-testid="market-share-apply">
            {t("market.share.apply")}
          </Button>
        </div>
      </form>

      {failed ? (
        <p role="alert" className="text-sm text-critical">
          {t("market.share.error")}
        </p>
      ) : data === null ? (
        <Skeleton lines={3} />
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-muted" data-testid="market-share-scope">
            {scopeLine(data)}
          </p>
          {data.winners.length === 0 ? (
            <EmptyState title={t("market.share.empty")} />
          ) : (
            <ol className="space-y-3">
              {data.winners.slice(0, TOP_WINNERS).map((w) => {
                const byCurrency = Object.entries(w.value_share_by_currency)
                  .map(([currency, share]) => `${currency} ${percent(share)}`)
                  .join(" · ");
                return (
                  <li key={w.winner} className="space-y-1" data-testid="market-share-winner">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span className="font-medium text-foreground [overflow-wrap:anywhere]">{w.winner}</span>
                      <span className="tabular-nums text-secondary">
                        {percent(w.count_share)} · {t("market.share.awards")} {w.award_count}
                      </span>
                    </div>
                    <div className="h-2 rounded-sm bg-surface-raised" aria-hidden="true">
                      <div
                        className="h-2 rounded-sm bg-accent-text"
                        style={{ width: `${Math.min(100, Number(w.count_share) * 100)}%` }}
                      />
                    </div>
                    <p className="text-xs text-muted">
                      {t("market.share.valueShare")}: {byCurrency || t("market.share.valueMissing")}
                    </p>
                  </li>
                );
              })}
            </ol>
          )}
          {data.scope.unnamed_count > 0 ? <p className="text-xs text-muted">{t("market.share.unnamed")}</p> : null}
        </div>
      )}
    </Panel>
  );
}
