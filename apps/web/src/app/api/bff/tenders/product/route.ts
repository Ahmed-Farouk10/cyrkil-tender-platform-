import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const params = new URLSearchParams({ q: request.nextUrl.searchParams.get("q") ?? "" });
  return proxyCoreApiJson(`/api/v1/tenders/product-search?${params.toString()}`, {
    method: "GET",
  });
}
