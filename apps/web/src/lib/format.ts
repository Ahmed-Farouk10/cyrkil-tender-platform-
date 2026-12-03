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

const DECIMAL = /^-?\d+(\.\d+)?$/;

// Intl formats a decimal *string* exactly (ES2023), rounding half up: no float math.
function formatDecimal(value: string, locale: Locale, options: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", options).format(
    value as unknown as number
  );
}

/** "610900.0000", "EUR" gives "EUR 610,900.00". `exact` keeps up to 4 decimals, for detail views. */
export function formatMoney(
  value: string | null | undefined,
  currency: string,
  locale: Locale,
  options: { exact?: boolean } = {}
): string {
  if (!value) return "—";
  if (!DECIMAL.test(value) || !/^[A-Z]{3}$/.test(currency)) return `${value} ${currency}`;
  return formatDecimal(value, locale, {
    style: "currency",
    currency,
    currencyDisplay: "code",
    ...(options.exact ? { maximumFractionDigits: 4 } : {}),
  });
}

/** "40.0000", "UNIT" gives "40 UNIT": trailing zeros dropped, up to 4 decimals. */
export function formatQty(value: string | null | undefined, locale: Locale, unit?: string): string {
  if (!value) return "—";
  const amount = DECIMAL.test(value)
    ? formatDecimal(value, locale, { maximumFractionDigits: 4 })
    : value;
  return unit ? `${amount} ${unit}` : amount;
}
