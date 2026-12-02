import { NextResponse, type NextRequest } from "next/server";
import { searchAllLivePortals } from "@/lib/livePortals";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const q = request.nextUrl.searchParams.get("q") ?? "all";
  const country = request.nextUrl.searchParams.get("country") ?? "ALL";
  const rawLimit = Number.parseInt(
    request.nextUrl.searchParams.get("limit") ?? "12",
    10
  );
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(rawLimit, 20))
    : 12;

  const result = await searchAllLivePortals({ q, country, limit });
  return NextResponse.json(result);
}
