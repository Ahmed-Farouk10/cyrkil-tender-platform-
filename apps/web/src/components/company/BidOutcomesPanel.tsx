"use client";

import { useEffect, useState } from "react";
import { companyErrorText } from "@/components/company/companyErrors";
import { Button, EmptyState, Panel, Skeleton, StatusBadge } from "@/components/ui";
import { confirmBidOutcome, listBidOutcomes } from "@/lib/bffClient";
import { formatRatePercent } from "@/lib/companies";
import { useI18n } from "@/lib/i18n";
import type { BidOutcomeCode, BidOutcomeItem, BidOutcomesResponse, WinRateItem } from "@/lib/types";

const OUTCOMES: BidOutcomeCode[] = ["WON", "LOST", "NO_AWARD"];
const RATE_GROUPS = ["buyer", "cpv_division", "country"] as const;

export interface BidOutcomesPanelProps {
  /** Changes when the company file changes, so the win rates reload with it. */
  refreshKey: number;
}

/** Awarded tenders with a suggested outcome. A person confirms each one; win rates count only confirmed outcomes. */
export function BidOutcomesPanel({ refreshKey }: BidOutcomesPanelProps) {
  const { t } = useI18n();
  const [data, setData] = useState<BidOutcomesResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busyTender, setBusyTender] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    listBidOutcomes()
      .then((next) => {
        if (alive) setData(next);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [refreshKey, retry]);

  const confirm = async (item: BidOutcomeItem, outcome: BidOutcomeCode) => {
    setBusyTender(item.tender_id);
    setError(null);
    try {
      await confirmBidOutcome(item.tender_id, outcome, crypto.randomUUID());
      // Reload the whole list: the win rates depend on every confirmed outcome.
      setData(await listBidOutcomes());
    } catch (err) {
      setError(companyErrorText(err, t));
    } finally {
      setBusyTender(null);
    }
  };

  if (failed) {
    return (
      <EmptyState
        tone="error"
        title={t("company.loadFailed")}
        action={
          <Button variant="secondary" onClick={() => setRetry((n) => n + 1)}>
            {t("company.retry")}
          </Button>
        }
      />
    );
  }
  if (!data) return <Skeleton lines={6} />;

  return (
    <div className="space-y-6" data-testid="bid-outcomes">
      <Panel title={t("company.outcomes.title")} description={t("company.outcomes.hint")}>
        {!data.own_company ? <p className="mb-4 text-sm text-muted">{t("company.outcomes.needOwn")}</p> : null}
        {error ? (
          <p role="alert" className="mb-4 text-sm font-medium text-critical">
            {error}
          </p>
        ) : null}
        {data.items.length === 0 ? (
          <EmptyState title={t("company.outcomes.empty")} />
        ) : (
          <ul className="divide-y divide-border">
            {data.items.map((item) => (
              <OutcomeRow
                key={item.tender_id}
                item={item}
                busy={busyTender === item.tender_id}
                onConfirm={(outcome) => void confirm(item, outcome)}
              />
            ))}
          </ul>
        )}
      </Panel>

      <Panel title={t("company.rates.title")} description={t("company.rates.hint")} data-testid="win-rates">
        <div className="grid gap-6 lg:grid-cols-3">
          {RATE_GROUPS.map((group) => (
            <RateTable key={group} title={t(`company.rates.${group}`)} rows={data.win_rates[group]} />
          ))}
        </div>
      </Panel>
    </div>
  );
}

function OutcomeRow({
  item,
  busy,
  onConfirm,
}: {
  item: BidOutcomeItem;
  busy: boolean;
  onConfirm: (outcome: BidOutcomeCode) => void;
}) {
  const { t } = useI18n();
  const suggestion = item.suggestion;
  const confirmed = item.confirmed;
  return (
    <li className="space-y-3 py-4" data-testid={`bid-outcome-${item.tender_id}`}>
      <div className="min-w-0">
        <p className="break-words text-sm font-medium text-foreground">{item.title}</p>
        <p className="break-words text-xs text-muted">
          {t("company.outcomes.buyer")}: {item.buyer_name} · {t("company.outcomes.awarded")}:{" "}
          {item.awarded_on ?? t("provenance.notRecorded")}
        </p>
        <p className="break-words text-xs text-muted">
          {t("company.outcomes.winner")}: {item.winner_name ?? t("provenance.notRecorded")}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-secondary">
        <span className="font-medium text-foreground">{t("company.suggest.label")}:</span>
        {suggestion ? (
          <>
            <span>{t(`company.outcome.${suggestion.outcome}`)}</span>
            {suggestion.match_kind ? (
              <StatusBadge
                code={suggestion.match_kind}
                label={t(`company.match.${suggestion.match_kind}`)}
                tone={suggestion.match_kind === "EXACT" ? "neutral" : "caution"}
              />
            ) : null}
            {suggestion.matched_name ? <span className="break-words">({suggestion.matched_name})</span> : null}
          </>
        ) : (
          <span>{t("company.suggest.none")}</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted">{t("company.outcomes.yourOutcome")}:</span>
        {OUTCOMES.map((outcome) => {
          const selected = confirmed?.outcome === outcome;
          return (
            <Button
              key={outcome}
              size="sm"
              variant={selected ? "primary" : "secondary"}
              aria-pressed={selected}
              disabled={busy}
              onClick={() => onConfirm(outcome)}
              data-testid={`outcome-${item.tender_id}-${outcome}`}
            >
              {t(`company.outcome.${outcome}`)}
            </Button>
          );
        })}
      </div>
      {confirmed?.confirmed_by_name ? (
        <p className="text-xs text-muted">
          {t("company.outcomes.confirmedBy")} {confirmed.confirmed_by_name}
        </p>
      ) : null}
    </li>
  );
}

function RateTable({ title, rows }: { title: string; rows: WinRateItem[] }) {
  const { t } = useI18n();
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold text-foreground">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{t("company.rates.empty")}</p>
      ) : (
        <table className="w-full text-left text-xs">
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-2 font-medium">{t("company.rates.key")}</th>
              <th className="py-1 pr-2 font-medium">{t("company.rates.wins")}</th>
              <th className="py-1 pr-2 font-medium">{t("company.rates.confirmed")}</th>
              <th className="py-1 font-medium">{t("company.rates.rate")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={row.key}>
                <td className="break-words py-1 pr-2">{row.key}</td>
                <td className="py-1 pr-2 tabular-nums">{row.wins}</td>
                <td className="py-1 pr-2 tabular-nums">{row.confirmed}</td>
                <td className="py-1 tabular-nums">
                  {row.enough ? (formatRatePercent(row.rate) ?? t("provenance.notRecorded")) : t("company.rates.notEnough")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
