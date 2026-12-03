import type { LivePortalNotice, SavedSearchQuery } from "@/lib/types";

/** Most notices one saved-search run reports to core-api (its request limit). */
export const MAX_NOTICES_PER_RUN = 50;

export interface MatchedNoticePayload {
  portal: string;
  external_ref: string;
  title: string;
  deadline: string | null;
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
  };
}
