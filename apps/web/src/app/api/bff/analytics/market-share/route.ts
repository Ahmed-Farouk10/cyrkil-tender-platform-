import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const search = request.nextUrl.searchParams.toString();
  return proxyCoreApiJson(`/api/v1/analytics/market-share${search ? `?${search}` : ""}`, { method: "GET" });
}
