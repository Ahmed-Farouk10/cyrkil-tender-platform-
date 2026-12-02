import type { NextResponse } from "next/server";
import { getAnalyticsBaseUrl, proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return proxyCoreApiJson("/analytics/awards", { method: "GET", baseUrl: await getAnalyticsBaseUrl() });
}
