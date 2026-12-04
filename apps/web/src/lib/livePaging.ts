/**
 * Live-search paging rules: which portals can be paged, how many pages there are, and which upstream
 * parameter each portal takes. Pure, so the fetchers, the BFF route and tests share one answer.
 */

/** Portals whose upstream API takes a real page or offset and reports a real total. */
export type PageablePortal = "TED_EU" | "BOAMP_FR" | "WORLD_BANK" | "SAM_GOV";

export const PAGEABLE_PORTALS: readonly PageablePortal[] = ["TED_EU", "BOAMP_FR", "WORLD_BANK", "SAM_GOV"];

/** The first search shows this many notices per portal. */
export const FIRST_PAGE_SIZE = 5;
/** Numbered pages hold this many notices. */
export const PAGE_SIZE = 10;
/**
 * How deep each portal can be paged, checked live on 4 Dec 2026: TED refuses page x limit > 15,000 and BOAMP
 * offset + limit > 10,000. World Bank pages to the end, capped here at 10,000.
 */
// shortcut: SAM.gov's maximum offset is unverified (it needs a key and spends quota); 1,000 until checked.
export const MAX_PAGED_RESULTS: Record<PageablePortal, number> = {
  TED_EU: 15_000,
  BOAMP_FR: 10_000,
  WORLD_BANK: 10_000,
  SAM_GOV: 1_000,
};

export function maxPage(portal: PageablePortal): number {
  return MAX_PAGED_RESULTS[portal] / PAGE_SIZE;
}

export function isPageablePortal(portal: string): portal is PageablePortal {
  return (PAGEABLE_PORTALS as readonly string[]).includes(portal);
}

/** Pages the pager offers for a portal's total, capped at how deep that portal can be paged. */
export function pageCount(portal: PageablePortal, total: number): number {
  return Math.ceil(Math.min(Math.max(total, 0), MAX_PAGED_RESULTS[portal]) / PAGE_SIZE);
}

/** The upstream paging parameter for a 1-based page. TED counts pages; the others count rows to skip. */
export function pagingParam(
  portal: PageablePortal,
  page: number,
  limit: number
): { name: "page" | "offset" | "os"; value: number } {
  if (portal === "TED_EU") return { name: "page", value: page };
  return { name: portal === "WORLD_BANK" ? "os" : "offset", value: (page - 1) * limit };
}

/** Pager buttons: the first and last page, the current page and its neighbours; null marks a gap. */
export function pageRange(current: number, count: number): Array<number | null> {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const shown = [...new Set([1, count, current - 1, current, current + 1])]
    .filter((p) => p >= 1 && p <= count)
    .sort((a, b) => a - b);
  return shown.flatMap((p, i) => (i > 0 && p - shown[i - 1] > 1 ? [null, p] : [p]));
}

/** Cache key for one page of one portal. Its shape differs from the first search's key, so they never collide. */
export function pageCacheKey(portal: PageablePortal, q: string, country: string, page: number): string {
  return JSON.stringify(["page", portal, q.toLowerCase(), country, page, PAGE_SIZE]);
}
