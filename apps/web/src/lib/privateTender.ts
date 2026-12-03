import type { CreatePrivateTenderRequest } from "@/lib/types";

export interface PrivateTenderForm {
  title: string;
  buyerName: string;
  buyerCountry: string;
  sectorCode: string;
  /** YYYY-MM-DD, or empty when the deadline is unknown. */
  closeDate: string;
  /** HH:MM (24 h), or empty when the buyer published no time. */
  closeTime: string;
  /** IANA zone, e.g. "Europe/Paris". Required with a time, never guessed. */
  timeZone: string;
  /** Lines typed by hand. Blank rows are dropped; nothing is estimated. */
  items?: PrivateItemForm[];
}

/** One line as typed: quantity and unit stay empty when the person left them empty. */
export interface PrivateItemForm {
  description: string;
  quantity: string;
  unit: string;
}

export const MAX_PRIVATE_ITEMS = 200;
const QUANTITY = /^\d+(\.\d{1,4})?$/;

export type PrivateTenderPayloadResult =
  | { ok: true; payload: CreatePrivateTenderRequest }
  | { ok: false; error: "DATE_INVALID" | "TIME_NEEDS_TIMEZONE" | "TIMEZONE_INVALID" | "ITEM_INVALID" };

/** Items as the API takes them. Null when a row has quantities but no description, or a quantity that is not positive. */
export function buildPrivateItems(rows: PrivateItemForm[]): CreatePrivateTenderRequest["items"] | null {
  const items: NonNullable<CreatePrivateTenderRequest["items"]> = [];
  for (const row of rows) {
    const description = row.description.trim();
    const quantity = row.quantity.trim();
    const unit = row.unit.trim();
    if (!description && !quantity && !unit) continue;
    if (!description) return null;
    if (quantity && (!QUANTITY.test(quantity) || Number(quantity) <= 0)) return null;
    items.push({ description, quantity: quantity || null, unit: unit || null });
  }
  return items.length <= MAX_PRIVATE_ITEMS ? items : null;
}

/** Offset in ms of `timeZone` from UTC at the instant `utcMs` (local wall clock minus UTC). */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const field = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const wallAsUtc = Date.UTC(field("year"), field("month") - 1, field("day"), field("hour"), field("minute"), field("second"));
  return wallAsUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Converts a wall-clock time in an IANA zone to a UTC ISO string. Null when the date does not exist. */
export function zonedWallTimeToUtcIso(date: string, time: string, timeZone: string): string | null {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(wall);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  // Two passes so a DST boundary near the time resolves to the offset that applies at the result.
  const first = wall - zoneOffsetMs(wall, timeZone);
  const utc = wall - zoneOffsetMs(first, timeZone);
  return new Date(utc).toISOString();
}

/**
 * Builds the private tender body. A time is sent only with its IANA zone; a date alone is flagged as having no
 * published time, never given an invented one.
 */
export function buildPrivateTenderPayload(form: PrivateTenderForm): PrivateTenderPayloadResult {
  const items = buildPrivateItems(form.items ?? []);
  if (items === null) return { ok: false, error: "ITEM_INVALID" };
  const base = {
    title: form.title.trim(),
    buyer_name: form.buyerName.trim(),
    buyer_country: form.buyerCountry,
    sector_code: form.sectorCode,
    items,
  };
  if (!form.closeDate) return { ok: true, payload: { ...base, closing_at_utc: null } };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.closeDate)) return { ok: false, error: "DATE_INVALID" };
  // A date alone keeps the platform's convention: end of day, flagged as no published time or zone.
  if (!form.closeTime)
    return { ok: true, payload: { ...base, closing_at_utc: `${form.closeDate}T23:59:59Z`, closing_time_published: false, buyer_timezone: null } };
  if (!form.timeZone) return { ok: false, error: "TIME_NEEDS_TIMEZONE" };
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: form.timeZone });
  } catch {
    return { ok: false, error: "TIMEZONE_INVALID" };
  }
  const utc = zonedWallTimeToUtcIso(form.closeDate, form.closeTime, form.timeZone);
  if (utc === null) return { ok: false, error: "DATE_INVALID" };
  return { ok: true, payload: { ...base, closing_at_utc: utc, closing_time_published: true, buyer_timezone: form.timeZone } };
}
