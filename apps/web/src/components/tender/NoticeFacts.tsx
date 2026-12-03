"use client";

import { ExternalLink } from "lucide-react";
import { Panel, StatusBadge, type StatusTone } from "@/components/ui";
import { relativeTime } from "@/components/tender/lifecycle";
import { formatMoney, formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NoticeStatus, TenderDetail } from "@/lib/types";

const TONES: Record<NoticeStatus, StatusTone> = {
  OPEN: "info",
  CANCELLED: "critical",
  AWARDED: "neutral",
  CLOSED: "neutral",
};

export function NoticeBadge({ status, testId }: { status: NoticeStatus; testId?: string }) {
  return <StatusBadge code={status} tone={TONES[status]} data-testid={testId} />;
}

/** When the tender was last compared with its official notice. */
export function CheckedLine({ iso }: { iso: string | null }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  if (!iso) return <span>{fr ? "Pas encore vérifié" : "Not checked yet"}</span>;
  return (
    <span title={formatReadableDate(iso, { locale })}>
      {fr ? "Vérifié auprès de la source officielle " : "Checked against the official source "}
      {relativeTime(iso, locale)}
    </span>
  );
}

export function ExternalTextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-1 font-medium text-accent-text [overflow-wrap:anywhere] hover:underline sm:min-h-6"
    >
      {children}
      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    </a>
  );
}

export function AwardPanel({ tender }: { tender: TenderDetail }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const { award } = tender;
  const link = tender.award_notice_url ?? tender.official_source_url;
  const safeLink = link?.startsWith("https://") ? link : null;
  const notice = award?.notice_ref ?? (fr ? "Voir l'avis officiel" : "See official notice");
  const facts: Array<[string, React.ReactNode]> = [
    [fr ? "Attributaire" : "Winner", award?.winner_name ?? (fr ? "Voir l'avis officiel" : "See official notice")],
    [
      fr ? "Montant" : "Amount",
      award?.awarded_value
        ? formatMoney(award.awarded_value, award.currency ?? "", locale)
        : fr
          ? "Non publié"
          : "Not published",
    ],
    [
      fr ? "Date d'attribution" : "Award date",
      award?.awarded_on
        ? formatReadableDate(award.awarded_on, { dateOnly: true, timeZone: "UTC", locale })
        : fr
          ? "Non publiée"
          : "Not published",
    ],
    [
      fr ? "Avis" : "Notice",
      safeLink ? <ExternalTextLink href={safeLink}>{notice}</ExternalTextLink> : notice,
    ],
  ];

  return (
    <Panel title={fr ? "Attribution" : "Award"} data-testid="award-panel">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {facts.map(([term, value]) => (
          <div key={term} className="min-w-0">
            <dt className="text-xs text-muted">{term}</dt>
            <dd className="mt-1 text-sm font-medium text-foreground tabular-nums [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
