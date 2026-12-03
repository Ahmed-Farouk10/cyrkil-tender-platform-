import type { BidReadinessResponse } from "@/lib/types";

const VIEWS = [
  "tenders",
  "search",
  "workspace",
  "sourcing",
  "governance",
  "market",
  "ai-lab",
  "countries",
] as const;

export type WorkspaceTab = (typeof VIEWS)[number];

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Reads `?view=&tender=`. Unknown values fall back: a tender opens its workspace, else the list. */
export function parseLocation(view: string | null, tender: string | null) {
  const tenderId = tender && UUID.test(tender) ? tender : null;
  const fallback: WorkspaceTab = tenderId ? "workspace" : "tenders";
  return { view: VIEWS.find((v) => v === view) ?? fallback, tenderId };
}

export function appHref(
  view: WorkspaceTab,
  tenderId: string | null,
  search?: { query: string; country: string }
): string {
  const params = new URLSearchParams({ view });
  if (tenderId) params.set("tender", tenderId);
  if (search) {
    params.set("q", search.query);
    if (search.country !== "ALL") params.set("country", search.country);
  }
  return `/?${params}`;
}

export function nextStep(
  readiness: BidReadinessResponse
): "sourcing" | "governance" | "export" {
  if (readiness.supplier_summary.total_evaluations === 0) return "sourcing";
  return readiness.bid_sections.some((s) => s.status !== "APPROVED")
    ? "governance"
    : "export";
}
