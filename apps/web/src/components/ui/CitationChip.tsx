"use client";

import { useI18n } from "@/lib/i18n";
import { cx } from "./cx";

export interface CitationChipProps {
  /** Shown on the chip: the clause, certificate, document or fact the point comes from. */
  label: string;
  /** Kind of source in plain words, e.g. "Certificate" or "Clause". */
  kind: string;
  page?: number | null;
  /** The exact words of the source, when the source is text. */
  quote?: string | null;
  className?: string;
}

/** Opens the source a point cites: its kind, page and the exact words it came from. */
export function CitationChip({ label, kind, page, quote, className }: CitationChipProps) {
  const { t } = useI18n();
  return (
    <details className={cx("group min-w-0 text-xs", className)} data-testid="citation-chip">
      <summary className="inline-flex max-w-full cursor-pointer list-none items-center gap-1 rounded-sm border border-border bg-surface px-2 py-0.5 font-medium text-accent-text hover:underline">
        <span className="min-w-0 truncate">{label}</span>
        <span aria-hidden="true" className="text-muted">
          {t("brief.citation.source")}
        </span>
      </summary>
      <div className="mt-2 space-y-1 rounded-md border border-border bg-surface p-3 text-secondary">
        <p>
          <span className="font-medium text-foreground">{kind}</span>
          {page ? <span> · {t("brief.citation.page")} {page}</span> : null}
        </p>
        {quote ? <blockquote className="border-l-2 border-border pl-2 italic">{quote}</blockquote> : null}
      </div>
    </details>
  );
}
