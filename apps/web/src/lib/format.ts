import type { DeadlineSummaryDTO, Locale } from "@/lib/types";

export function formatReadableDate(
  iso: string | null | undefined,
  options: { timeZone?: string; dateOnly?: boolean; locale?: Locale } = {}
): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  const format = (timeZone?: string) =>
    new Intl.DateTimeFormat(options.locale === "fr" ? "fr-FR" : "en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      ...(options.dateOnly ? {} : { hour: "2-digit", minute: "2-digit" }),
      ...(timeZone ? { timeZone } : {}),
    }).format(parsed);
  try {
    return format(options.timeZone);
  } catch {
    return format(); // unknown IANA zone
  }
}

/** Closing date as the buyer published it. No published zone: UTC keeps the notice's own digits. */
export function formatBuyerDeadline(dl: DeadlineSummaryDTO, locale: Locale): string {
  return formatReadableDate(dl.closing_at_buyer_tz ?? dl.closing_at_utc, {
    timeZone: dl.buyer_timezone ?? "UTC",
    dateOnly: !dl.closing_time_published,
    locale,
  });
}

/** Converting to the user's zone needs both a published time and a published zone. */
export function formatUserDeadline(dl: DeadlineSummaryDTO, locale: Locale): string {
  if (!dl.closing_time_published || !dl.timezone_published) return "—";
  return formatReadableDate(dl.closing_at_user_tz ?? dl.closing_at_utc, {
    timeZone: dl.user_timezone,
    locale,
  });
}
