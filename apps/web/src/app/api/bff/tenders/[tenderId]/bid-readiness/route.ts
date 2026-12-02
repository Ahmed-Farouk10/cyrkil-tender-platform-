import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  const userTimezone = request.nextUrl.searchParams.get("user_timezone");
  const params = new URLSearchParams();
  if (userTimezone) {
    params.set("user_timezone", userTimezone);
  }
  const qs = params.toString();
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/bid-readiness${qs ? `?${qs}` : ""}`,
    { method: "GET" }
  );
}
