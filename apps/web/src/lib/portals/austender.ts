import type { LiveMarketAwardItem } from "../types";

/** Australia AusTender contracts published in a window, official OCDS API (no key). */
const OCDS_BASE = "https://api.tenders.gov.au/ocds/findByDates/contractPublished";
const SEARCH_URL = "https://www.tenders.gov.au/cn/search";
const WINDOW_MS = 7 * 86_400_000;
/** Same wording the TED award mapper uses when the feed carries no award reasons. */
const NO_REASON = "Award reasons not published in summary feed — inspect official notice";

export const AUSTENDER_TIMEOUT_MS = 8_000;

interface OcdsRelease {
  ocid?: string;
  id?: string;
  date?: string;
  parties?: Array<{ name?: string; roles?: string[] }>;
  awards?: Array<{ suppliers?: Array<{ name?: string }> }>;
  contracts?: Array<{
    id?: string;
    description?: string;
    dateSigned?: string;
    value?: { amount?: string; currency?: string };
  }>;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * Maps OCDS releases to award items. One item per release, from its first contract; a release
 * without a contract id is skipped because the CN id is the notice reference. The API has no keyword
 * parameter, so q is matched against the contract description locally; "all" applies no filter.
 */
export function mapAusTenderReleases(
  releases: OcdsRelease[],
  q: string,
  limit: number
): LiveMarketAwardItem[] {
  const needle = q && q.toLowerCase() !== "all" ? q.toLowerCase() : "";
  const items: LiveMarketAwardItem[] = [];
  for (const r of releases) {
    const contract = r.contracts?.[0];
    const cn = text(contract?.id);
    if (!contract || !cn) continue;
    const title = text(contract.description) ?? `AusTender Contract ${cn}`;
    if (needle && !title.toLowerCase().includes(needle)) continue;
    const buyer = r.parties?.find((p) => p.roles?.includes("procuringEntity"));
    const suppliers = (r.awards ?? []).flatMap((a) => (a.suppliers ?? []).map((s) => text(s.name)).filter((n): n is string => n !== null));
    const amount = contract.value?.amount;
    items.push({
      id: `aus-awd-${cn}`,
      portal: "AUSTENDER_AU",
      notice_ref: cn,
      title,
      buyer_name: text(buyer?.name) ?? "Australian Government Entity",
      country: "AU",
      winner_name: suppliers.length ? suppliers.join("; ") : null,
      awarded_value: typeof amount === "string" && amount !== "" ? amount : null,
      currency: text(contract.value?.currency),
      published_on: (text(contract.dateSigned) ?? text(r.date))?.slice(0, 10) ?? null,
      official_url: SEARCH_URL,
      reason_disclosure: NO_REASON,
    });
    if (items.length >= limit) break;
  }
  return items;
}

/** Reads the first page of contracts published in the last 7 days (the API paginates; links.next is not followed). */
export async function fetchAusTenderAwards(q: string, limit: number): Promise<LiveMarketAwardItem[]> {
  const to = new Date();
  const from = new Date(to.getTime() - WINDOW_MS);
  const stamp = (d: Date) => `${d.toISOString().slice(0, 19)}Z`;
  const res = await fetch(`${OCDS_BASE}/${stamp(from)}/${stamp(to)}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(AUSTENDER_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`AusTender awards returned ${res.status}`);
  const data = (await res.json()) as { releases?: OcdsRelease[] };
  return mapAusTenderReleases(data.releases ?? [], q, limit);
}
