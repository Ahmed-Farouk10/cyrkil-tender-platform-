import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  const fromVersion = request.nextUrl.searchParams.get("from_version") ?? "1";
  const toVersion = request.nextUrl.searchParams.get("to_version") ?? "2";
  const userTimezone = request.nextUrl.searchParams.get("user_timezone") ?? "UTC";
  const params = new URLSearchParams({
    from_version: fromVersion,
    to_version: toVersion,
    user_timezone: userTimezone,
  });
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/diff?${params.toString()}`,
    { method: "GET" }
  );
}
