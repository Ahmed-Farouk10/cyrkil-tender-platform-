"use client";

import { StatusBadge } from "@/components/ui";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

/**
 * Where a value came from, next to the value: an HS code or a cost line. NEEDS_REVIEW shows the caution tone with the
 * label; the source text itself comes from the translation keys, never from the data.
 */
export interface ProvenanceLabelProps {
  kind: "hs" | "cost";
  /** The stored provenance code, for example AI_SUGGESTED or QUOTE. */
  source: string;
  status: "VERIFIED" | "NEEDS_REVIEW";
  /** The date a person confirmed the value, when one is recorded. */
  checkedOn?: string | null;
  "data-testid"?: string;
}

export function ProvenanceLabel({ kind, source, status, checkedOn, "data-testid": testId }: ProvenanceLabelProps) {
  const { t, locale } = useI18n();
  const key = `provenance.${kind}.${source}`;
  const fallback = kind === "hs" ? "provenance.hs.UNKNOWN" : "provenance.cost.ENTERED";
  const label = t(key) === key ? t(fallback) : t(key);
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1.5" data-testid={testId}>
      <StatusBadge code={status} label={label} />
      {checkedOn ? (
        <span className="text-xs text-muted">{formatReadableDate(checkedOn, { locale, dateOnly: true })}</span>
      ) : null}
    </span>
  );
}
