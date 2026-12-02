import type { NextResponse } from "next/server";
import { getAnalyticsBaseUrl, proxyCoreApiJson } from "@/lib/coreApi";

export async function GET(): Promise<NextResponse> {
  return proxyCoreApiJson("/analytics/demand", { method: "GET", baseUrl: getAnalyticsBaseUrl() });
}
