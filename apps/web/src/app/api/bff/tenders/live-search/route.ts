import { after, NextResponse, type NextRequest } from "next/server";
import { SOURCE_PORTALS, type SourceKey } from "@/components/tender/lifecycle";
import { searchAllLivePortals } from "@/lib/livePortals";
import { sectorById } from "@/lib/sectors";
import { recordSourceOutcomes } from "@/lib/tenderRefresh";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const q = request.nextUrl.searchParams.get("q") ?? "all";
  const country = request.nextUrl.searchParams.get("country") ?? "ALL";
  const sector = request.nextUrl.searchParams.get("sector") || undefined;
  const buyer = request.nextUrl.searchParams.get("buyer")?.slice(0, 120) || undefined;
  if (sector && !sectorById(sector)) {
    return NextResponse.json({ detail: "Unknown sector." }, { status: 422 });
  }
  const rawLimit = Number.parseInt(
    request.nextUrl.searchParams.get("limit") ?? "12",
    10
  );
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(rawLimit, 20))
    : 12;

  const result = await searchAllLivePortals({ q, country, sector, buyer, limit });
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
