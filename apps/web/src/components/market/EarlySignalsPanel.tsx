"use client";

import { useEffect, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import {
  Button,
  DataTable,
  EmptyState,
  Field,
  Panel,
  Skeleton,
  StatusBadge,
  Textarea,
  type Column,
} from "@/components/ui";
import { listEarlySignals, listSignalReviews, recordSignalReview } from "@/lib/bffClient";
import type { EarlySignal } from "@/lib/earlySignals";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { canSave, latestReviewBySignal, matchesFilter, type SignalFilter } from "@/lib/signalReview";
import type { SignalDecision, SignalReviewItem } from "@/lib/types";

const FILTERS: SignalFilter[] = ["ALL", "UNREVIEWED", "CONFIRMED", "DISMISSED"];
const FILTER_LABEL: Record<SignalFilter, string> = {
  ALL: "market.signals.filter.all",
  UNREVIEWED: "market.signals.filter.unreviewed",
  CONFIRMED: "market.signals.filter.confirmed",
  DISMISSED: "market.signals.filter.dismissed",
};

interface Draft {
  id: string;
  note: string;
}

/** World Bank projects being prepared or financed. Separate from tenders: never merged into the tender list. */
export function EarlySignalsPanel() {
  const { t, locale } = useI18n();
  const [signals, setSignals] = useState<EarlySignal[] | null>(null);
  const [reviews, setReviews] = useState<Map<string, SignalReviewItem>>(new Map());
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<SignalFilter>("ALL");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([listEarlySignals(), listSignalReviews()])
      .then(([signalList, reviewList]) => {
        if (cancelled) return;
        setSignals(signalList.items);
        setReviews(latestReviewBySignal(reviewList.items));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const visible = useMemo(
    () => (signals ?? []).filter((s) => matchesFilter(s.id, reviews, filter)),
    [signals, reviews, filter]
  );

  async function save(signal: EarlySignal, status: SignalDecision, note: string) {
    setBusy(signal.id);
    setSaveFailed(false);
    try {
      const saved = await recordSignalReview(
        { signal_source: "WORLD_BANK", signal_id: signal.id, status, note: note.trim() || null },
        crypto.randomUUID()
      );
      setReviews((previous) => new Map(previous).set(saved.signal_id, saved));
      setDraft(null);
    } catch {
      setSaveFailed(true);
    } finally {
      setBusy(null);
    }
  }

  const columns: Column<EarlySignal>[] = [
    {
      key: "project",
      header: t("market.signals.project"),
      cell: (s) => (
        <div className="min-w-0 space-y-1">
          <div className="font-medium text-foreground [overflow-wrap:anywhere]">{s.project}</div>
          <div className="font-mono text-xs text-muted">{s.id}</div>
        </div>
      ),
    },
    {
      key: "country",
      header: t("market.signals.country"),
      cell: (s) => <span className="text-sm text-secondary">{s.country ?? t("market.signals.statusMissing")}</span>,
    },
    {
      key: "amount",
      header: t("market.signals.amount"),
      numeric: true,
      cell: (s) => (
        <span className="tabular-nums text-sm text-secondary">{s.amount ?? t("market.signals.amountMissing")}</span>
      ),
    },
    {
      key: "status",
      header: t("market.signals.status"),
      cell: (s) => <span className="text-sm text-secondary">{s.status ?? t("market.signals.statusMissing")}</span>,
    },
    {
      key: "link",
      header: t("market.signals.link"),
      cell: (s) => (
        <a
          href={s.official_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline"
        >
          <span>{t("market.signals.link")}</span>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      ),
    },
    {
      key: "decision",
      header: t("market.signals.decision"),
      cell: (s) => {
        const review = reviews.get(s.id);
        const open = draft?.id === s.id ? draft : null;
        const pending = busy === s.id;
        return (
          <div className="min-w-[14rem] space-y-2" data-testid={`signal-decision-${s.id}`}>
            <StatusBadge
              code={review?.status ?? "UNREVIEWED"}
              label={review ? t(`market.signals.status.${review.status}`) : t("market.signals.status.unreviewed")}
            />
            {review ? (
              <p className="text-xs text-muted">
                {t("market.signals.reviewedBy")} {review.reviewed_by_name ?? "—"} ·{" "}
                {formatReadableDate(review.reviewed_at, { locale })}
              </p>
            ) : null}
            {review?.note ? (
              <p className="text-xs text-secondary">
                {t("market.signals.reason")}: {review.note}
              </p>
            ) : null}
            {open ? (
              <div className="space-y-2">
                <Field label={t("market.signals.reason")} hint={t("market.signals.reasonHint")}>
                  <Textarea
                    data-testid="signal-reason"
                    maxLength={500}
                    value={open.note}
                    onChange={(e) => setDraft({ id: s.id, note: e.target.value })}
                  />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    data-testid="signal-dismiss-save"
                    loading={pending}
                    disabled={busy !== null || !canSave("DISMISSED", open.note)}
                    onClick={() => save(s, "DISMISSED", open.note)}
                  >
                    {t("market.signals.dismiss")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                    {t("market.signals.cancel")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="signal-confirm"
                  loading={pending}
                  disabled={busy !== null}
                  onClick={() => save(s, "CONFIRMED", "")}
                >
                  {t("market.signals.confirm")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="signal-dismiss-open"
                  disabled={busy !== null}
                  onClick={() => setDraft({ id: s.id, note: review?.note ?? "" })}
                >
                  {t("market.signals.dismiss")}
                </Button>
              </div>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-4" data-testid="early-signals-panel">
      <h2 className="text-base font-semibold text-foreground">{t("market.signals.heading")}</h2>
      <div role="group" aria-label={t("market.signals.title")} className="flex flex-wrap gap-2" data-testid="signal-filter">
        {FILTERS.map((f) => (
          <Button
            key={f}
            size="sm"
            variant={filter === f ? "primary" : "ghost"}
            aria-pressed={filter === f}
            data-testid={`signal-filter-${f.toLowerCase()}`}
            onClick={() => setFilter(f)}
          >
            {t(FILTER_LABEL[f])}
          </Button>
        ))}
      </div>
      {saveFailed ? (
        <p role="alert" className="text-sm text-critical">
          {t("market.signals.saveFailed")}
        </p>
      ) : null}
      <Panel flush title={t("market.signals.title")}>
        {failed ? (
          <div className="p-4 sm:p-6">
            <EmptyState tone="error" title={t("market.signals.error")} />
          </div>
        ) : signals === null ? (
          <div className="p-4 sm:p-6">
            <Skeleton lines={3} />
          </div>
        ) : (
          <DataTable
            caption={t("market.signals.title")}
            columns={columns}
            rows={visible}
            rowKey={(s) => s.id}
            empty={<EmptyState title={t("market.signals.empty")} />}
          />
        )}
      </Panel>
      <p className="text-xs text-muted" data-testid="early-signals-not-connected">
        {t("market.signals.notConnected")}
      </p>
    </div>
  );
}
