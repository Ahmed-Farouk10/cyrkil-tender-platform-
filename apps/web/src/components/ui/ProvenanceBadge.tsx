"use client";

import { ExternalLink } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { formatReadableDate } from "@/lib/format";
import { StatusBadge } from "./StatusBadge";
import { cx } from "./cx";

export interface ProvenanceBadgeProps {
  /** Where the fact comes from, already worded for the reader, e.g. "GLEIF, the official LEI register". */
  source: string;
  /** ISO date the source was checked. Shown as "Not recorded" when missing. */
  checkedOn: string | null;
  /** VERIFIED or NEEDS_REVIEW. */
  status: string;
  /** Opens the source in a new tab. */
  href?: string | null;
  className?: string;
}

/** Where a fact came from, when it was checked, and whether a person has confirmed it. Used wherever a fact is shown. */
export function ProvenanceBadge({ source, checkedOn, status, href, className }: ProvenanceBadgeProps) {
  const { t, locale } = useI18n();
  const checked = checkedOn ? formatReadableDate(checkedOn, { dateOnly: true, locale }) : t("provenance.notRecorded");
  return (
    <span className={cx("inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-secondary", className)}>
      <StatusBadge code={status} />
      <span className="min-w-0 break-words">{source}</span>
      <span aria-hidden="true" className="text-muted">
        ·
      </span>
      <span>
        {t("provenance.checkedOn")} {checked}
      </span>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium text-accent-text underline-offset-2 hover:underline"
        >
          {t("provenance.openSource")}
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      ) : null}
    </span>
  );
}
