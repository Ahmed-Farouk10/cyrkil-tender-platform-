/** Which markets import a product: UN Comtrade's public preview API (no key). https://comtradeapi.un.org */

export interface ImportMarket {
  country_iso3: string;
  name: string;
  /** Whole US dollars as reported, as a string. */
  value_usd: string;
}

export interface ImportMarketsResponse {
  status: "ok" | "no_data" | "error";
  hs_code: string;
  hs_description: string | null;
  year: number | null;
  reporting_countries: number;
  retrieved_at_utc: string;
  items: ImportMarket[];
}

interface ComtradeRow {
  reporterISO?: string;
  reporterDesc?: string;
  cmdDesc?: string;
  primaryValue?: number;
}

/** Comtrade classifies at 2, 4 or 6 digits; anything finer is cut back. */
export function comtradeCode(raw: string): string | null {
  const digits = raw.replace(/[.\s]/g, "");
  if (!/^\d{2,10}$/.test(digits)) return null;
  return digits.slice(0, Math.min(6, digits.length - (digits.length % 2)));
}

const CACHE_TTL_MS = 3_600_000;
// shortcut: per-instance cache, move to a shared cache if traffic grows
const cache = new Map<string, ImportMarketsResponse>();

async function fetchYear(hs: string, year: number): Promise<ComtradeRow[]> {
  const params = new URLSearchParams({
    period: String(year),
    cmdCode: hs,
    flowCode: "M",
    partnerCode: "0", // the world
    partner2Code: "0",
    customsCode: "C00",
    motCode: "0",
    maxRecords: "500", // the preview endpoint's ceiling; one row per reporting country
    includeDesc: "true",
  });
  const res = await fetch(`https://comtradeapi.un.org/public/v1/preview/C/A/HS?${params.toString()}`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`UN Comtrade returned ${res.status}`);
  const body = (await res.json()) as { data?: ComtradeRow[] };
  if (!Array.isArray(body.data)) throw new Error("UN Comtrade returned an unexpected response");
  return body.data;
}

/** The ten largest importers in the newest of the last two full years that has data. */
export async function getImportMarkets(hs: string, now: Date = new Date()): Promise<ImportMarketsResponse> {
  const hit = cache.get(hs);
  if (hit && now.getTime() - Date.parse(hit.retrieved_at_utc) < CACHE_TTL_MS) return hit;

  const empty = { hs_code: hs, hs_description: null, year: null, reporting_countries: 0, items: [] };
  const retrieved_at_utc = now.toISOString();
  try {
    for (const year of [now.getUTCFullYear() - 1, now.getUTCFullYear() - 2]) {
      const rows = (await fetchYear(hs, year)).filter((r) => r.reporterDesc && typeof r.primaryValue === "number");
      if (rows.length === 0) continue;
      const result: ImportMarketsResponse = {
        status: "ok",
        hs_code: hs,
        hs_description: rows[0].cmdDesc ?? null,
        year,
        reporting_countries: rows.length,
        retrieved_at_utc,
        items: rows
          .sort((a, b) => b.primaryValue! - a.primaryValue!)
          .slice(0, 10)
          .map((r) => ({ country_iso3: r.reporterISO ?? "", name: r.reporterDesc!, value_usd: r.primaryValue!.toFixed(0) })),
      };
      cache.set(hs, result);
      return result;
    }
    return { ...empty, status: "no_data", retrieved_at_utc };
  } catch {
    return { ...empty, status: "error", retrieved_at_utc };
  }
}
