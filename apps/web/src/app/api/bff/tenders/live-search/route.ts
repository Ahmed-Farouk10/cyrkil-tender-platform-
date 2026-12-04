import { after, NextResponse, type NextRequest } from "next/server";
import { SOURCE_PORTALS, type SourceKey } from "@/components/tender/lifecycle";
import { fetchLivePortalPage, SamQuotaError, searchAllLivePortals } from "@/lib/livePortals";
import { FIRST_PAGE_SIZE, isPageablePortal, maxPage, pageCount } from "@/lib/livePaging";
import { sectorById } from "@/lib/sectors";
import { recordSourceOutcomes } from "@/lib/tenderRefresh";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const q = params.get("q") ?? "all";
  const country = params.get("country") ?? "ALL";
  const sector = params.get("sector") || undefined;
  const buyer = params.get("buyer")?.slice(0, 120) || undefined;

  // Page mode: one numbered page of one portal, requested by the pager.
  const portal = params.get("portal");
  if (portal !== null) {
    const page = Number(params.get("page") ?? "1");
    if (sector || buyer || !isPageablePortal(portal) || !Number.isInteger(page) || page < 1 || page > maxPage(portal)) {
      return NextResponse.json({ error: "PAGING_UNAVAILABLE" }, { status: 422 });
    }
    try {
      const result = await fetchLivePortalPage(portal, q, country, page);
      return NextResponse.json({
        portal,
        page,
        page_count: pageCount(portal, result.total),
        total: result.total,
        items: result.items,
      });
    } catch (error) {
      if (error instanceof SamQuotaError) {
        // A quota pause is an answer, not a failure: the panel shows when SAM.gov is back.
        return NextResponse.json({
          portal,
          page,
          error: "SAM_QUOTA",
          sam_available_at: error.availableAt.toISOString(),
          total: 0,
          items: [],
        });
      }
      return NextResponse.json({ error: "PORTAL_UNAVAILABLE" }, { status: 502 });
    }
  }

  if (sector && !sectorById(sector)) {
    return NextResponse.json({ detail: "Unknown sector." }, { status: 422 });
  }
  // Per-portal mode (the search panel): up to FIRST_PAGE_SIZE notices from each portal, no overall cap.
  const rawPerPortal = params.get("per_portal");
  const result = rawPerPortal !== null
    ? await searchAllLivePortals({
        q,
        country,
        sector,
        buyer,
        perPortal: Math.max(1, Math.min(Number.parseInt(rawPerPortal, 10) || FIRST_PAGE_SIZE, FIRST_PAGE_SIZE)),
      })
    : await searchAllLivePortals({ q, country, sector, buyer, limit: clampLimit(params.get("limit")) });
  // After the response: the coverage view's "last update" must never slow a search down.
  after(() =>
    recordSourceOutcomes(
      (Object.keys(SOURCE_PORTALS) as SourceKey[])
        .filter((key) => result.sources[key] !== "skipped")
        .map((key) => {
          const ok = result.sources[key] === "ok";
          return {
            source_id: SOURCE_PORTALS[key],
            ok,
            at: result.checked_at_utc,
            ...(ok ? { item_count: result.items.filter((i) => i.portal === SOURCE_PORTALS[key]).length } : { error: "unavailable" }),
          };
        })
    )
  );
  return NextResponse.json(result);
}

function clampLimit(raw: string | null): number {
  const parsed = Number.parseInt(raw ?? "12", 10);
  return Number.isFinite(parsed) ? Math.max(1, Math.min(parsed, 20)) : 12;
}
