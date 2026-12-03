import { callCoreInternal } from "@/lib/tenderRefresh";
import { searchAllLivePortals } from "@/lib/livePortals";
import { MAX_NOTICES_PER_RUN, toMatchedNoticePayload } from "@/lib/savedSearches";
import type { SavedSearchQuery } from "@/lib/types";

/** Scheduled matching of saved searches: each due search is run at the official portals and its notices reported. */

const SEARCHES_PER_RUN = 5;
const RESULTS_PER_SEARCH = 20;

interface DueSavedSearch {
  id: string;
  tenant_id: string;
  name: string;
  query: SavedSearchQuery;
}

export interface SavedSearchRunSummary {
  due: number;
  matched: number;
  failed: number;
}

/** Runs due searches until `stopAt` (epoch ms). Never throws: one failing search does not stop the others. */
export async function runDueSavedSearches(token: string, stopAt: number): Promise<SavedSearchRunSummary> {
  const due = await fetchDueSearches(token);
  const summary: SavedSearchRunSummary = { due: due.length, matched: 0, failed: 0 };
  for (const search of due) {
    if (Date.now() > stopAt) break;
    if (await runSearch(search, token)) summary.matched += 1;
    else summary.failed += 1;
  }
  return summary;
}

async function fetchDueSearches(token: string): Promise<DueSavedSearch[]> {
  try {
    const res = await callCoreInternal(`/api/v1/internal/saved-searches/due?limit=${SEARCHES_PER_RUN}`, token);
    if (!res.ok) {
      console.warn("saved_search_due_rejected", res.status);
      return [];
    }
    return ((await res.json()) as { items: DueSavedSearch[] }).items;
  } catch {
    console.warn("saved_search_core_unreachable");
    return [];
  }
}

async function runSearch(search: DueSavedSearch, token: string): Promise<boolean> {
  try {
    const { items } = await searchAllLivePortals({
      q: search.query.q,
      countries: search.query.countries,
      sector: search.query.sector ?? undefined,
      limit: RESULTS_PER_SEARCH,
    });
    const res = await callCoreInternal(
      `/api/v1/internal/saved-searches/${encodeURIComponent(search.id)}/matches`,
      token,
      { tenant_id: search.tenant_id, notices: items.slice(0, MAX_NOTICES_PER_RUN).map(toMatchedNoticePayload) }
    );
    if (!res.ok) console.warn("saved_search_match_rejected", search.id, res.status);
    return res.ok;
  } catch {
    // Portal errors carry a status only, never a URL or key.
    console.warn("saved_search_run_failed", search.id);
    return false;
  }
}
