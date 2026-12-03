"use client";

import { useMemo } from "react";
import { Search } from "lucide-react";
import { CheckedLine, NoticeBadge } from "@/components/tender/NoticeFacts";
import { portalName, relativeDay } from "@/components/tender/lifecycle";
import { Button, DataTable, EmptyState, PageHeader, Panel, Skeleton, StatusBadge, type Column } from "@/components/ui";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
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
    // Open notices by nearest deadline, then past deadlines, then no deadline, then ended notices.
    const rank = (t: TenderSummaryItem): [number, number] => {
      const ts = t.closing_at_utc ? Date.parse(t.closing_at_utc) : Number.NaN;
      if (t.notice_status !== "OPEN") return [3, -(ts || 0)];
      if (!Number.isFinite(ts)) return [2, 0];
      return ts >= now ? [0, ts] : [1, -ts];
    };
    return [...tenders].sort((a, b) => {
      const [ga, va] = rank(a);
      const [gb, vb] = rank(b);
      return ga - gb || va - vb;
    });
  }, [tenders]);

  const columns: Column<TenderSummaryItem>[] = [
    {
      key: "tender",
      header: fr ? "Appel d'offres" : "Tender",
      // Inline content only: this cell is the row's button.
      cell: (tender) => (
        <span className="block min-w-0 [overflow-wrap:anywhere]">
          <span className="line-clamp-3 font-semibold text-foreground sm:line-clamp-2">{tender.title}</span>
          <span className="mt-1 block text-xs text-secondary">
            {tender.buyer_name} · {tender.buyer_country}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
            <span className="font-mono">{tender.external_ref}</span>
            {tender.is_simulated_seed ? (
              <StatusBadge code="SIMULATED_TRIAL_SEED" />
            ) : (
              <span>{portalName(tender.source_portal)}</span>
            )}
          </span>
        </span>
      ),
    },
    {
      key: "deadline",
      header: fr ? "Date limite" : "Deadline",
      className: "sm:w-44",
      cell: (tender) => {
        if (!tender.closing_at_utc) {
          return <span className="text-muted">{fr ? "Non publiée" : "Not published"}</span>;
        }
        const timeZone = tender.buyer_timezone ?? "UTC";
        return (
          <span className="block tabular-nums max-sm:text-right">
            {/* A countdown on an ended notice would read as still biddable. */}
            {tender.notice_status === "OPEN" ? (
              <span className="block font-medium text-foreground first-letter:uppercase">
                {relativeDay(tender.closing_at_utc, locale, timeZone)}
              </span>
            ) : null}
            <span className="block text-secondary">
              {formatReadableDate(tender.closing_at_utc, {
                timeZone,
                dateOnly: !tender.closing_time_published,
                locale,
              })}
            </span>
            <span className="block text-xs text-muted">
              {!tender.closing_time_published
                ? fr
                  ? "Heure non publiée"
                  : "Time not published"
                : (tender.buyer_timezone ?? (fr ? "Fuseau non publié" : "Time zone not published"))}
            </span>
          </span>
        );
      },
    },
    {
      key: "notice",
      header: fr ? "Avis" : "Notice",
      className: "sm:w-52",
      cell: (tender) => (
        <span className="flex min-w-0 flex-col items-start gap-1 max-sm:items-end max-sm:text-right">
          <NoticeBadge status={tender.notice_status} />
          <span className="text-xs text-muted">
            <CheckedLine iso={tender.last_checked_at} />
          </span>
        </span>
      ),
    },
    {
      key: "bid",
      header: fr ? "Notre offre" : "Our bid",
      className: "sm:w-44",
      cell: (tender) => <StatusBadge code={tender.status} />,
    },
  ];

  return (
    <div className="space-y-4" data-testid="tender-list-view">
      <PageHeader
        title={fr ? "Appels d'offres" : "Tenders"}
        description={
          fr
            ? "Ouvrez un dossier pour décider d'y répondre, chiffrer et faire approuver."
            : "Open a tender to decide whether to bid, price it and get it approved."
        }
        actions={
          <Button onClick={onSearch}>
            <Search className="h-4 w-4" aria-hidden="true" />
            {fr ? "Trouver d'autres appels d'offres" : "Find more tenders"}
          </Button>
        }
      />

      {sortedTenders === null ? (
        // A failed load is reported above the view, with Retry.
        failed ? null : (
          <Panel>
            <Skeleton lines={3} className="h-14 w-full" />
          </Panel>
        )
      ) : (
        <Panel flush>
          <DataTable
            caption={fr ? "Appels d'offres suivis" : "Tracked tenders"}
            columns={columns}
            rows={sortedTenders}
            rowKey={(tender) => tender.id}
            rowTestId={(tender) => `tender-row-${tender.external_ref}`}
            onRowClick={(tender) => onOpen(tender.id)}
            empty={
              <EmptyState
                title={fr ? "Aucun appel d'offres suivi" : "No tenders tracked yet"}
                description={fr ? "Cherchez-en un et importez-le." : "Search for one and import it."}
                action={
                  <Button variant="primary" onClick={onSearch}>
                    {fr ? "Rechercher des appels d'offres" : "Search tenders"}
                  </Button>
                }
              />
            }
          />
        </Panel>
      )}
    </div>
  );
}
