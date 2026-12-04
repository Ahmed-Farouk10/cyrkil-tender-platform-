import type { LivePortalNotice, SavedSearchQuery } from "@/lib/types";

/** Most notices one saved-search run reports to core-api (its request limit). */
export const MAX_NOTICES_PER_RUN = 50;

export interface MatchedNoticePayload {
  portal: string;
  external_ref: string;
  title: string;
  deadline: string | null;
  buyer_name: string | null;
  country: string | null;
  official_url: string | null;
}

/** The saved query of the Search screen: "ALL" means every country, an empty sector means none. */
export function buildSavedSearchQuery(q: string, country: string, sector: string): SavedSearchQuery {
  return {
    q: q.trim(),
    countries: country && country !== "ALL" ? [country] : [],
    sector: sector || null,
  };
}

/** Shapes a live-portal notice for core-api, within its field limits; the deadline stays as published. */
export function toMatchedNoticePayload(notice: LivePortalNotice): MatchedNoticePayload {
  return {
    portal: notice.portal.slice(0, 40),
    external_ref: notice.external_ref.slice(0, 200),
    title: notice.title.slice(0, 500),
    deadline: notice.deadline,
    buyer_name: notice.buyer_name ? notice.buyer_name.slice(0, 300) : null,
    // Only a real ISO code: a name or a longer value is left out rather than cut.
    country: /^[A-Z]{2}$/.test(notice.country) ? notice.country : null,
    official_url: notice.official_url && notice.official_url.length <= 1000 ? notice.official_url : null,
  };
}
