import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const archived = request.nextUrl.searchParams.get("archived") === "true";
  return proxyCoreApiJson(`/api/v1/tenders?limit=50${archived ? "&archived=true" : ""}`, {
    method: "GET",
  });
}
