import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const q = request.nextUrl.searchParams.get("q") ?? "";
  const limit = request.nextUrl.searchParams.get("limit") ?? "20";
  const params = new URLSearchParams({ q, limit });
  for (const name of ["sector", "country", "buyer", "open_only"]) {
    const value = request.nextUrl.searchParams.get(name);
    if (value) params.set(name, value);
  }
  return proxyCoreApiJson(`/api/v1/tenders/search?${params.toString()}`, {
    method: "GET",
  });
}
