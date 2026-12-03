import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const archived = request.nextUrl.searchParams.get("archived") === "true";
  const params = new URLSearchParams({ limit: "50" });
  if (archived) params.set("archived", "true");
  for (const name of ["sector", "country", "buyer", "open_only"]) {
    const value = request.nextUrl.searchParams.get(name);
    if (value) params.set(name, value);
  }
  return proxyCoreApiJson(`/api/v1/tenders?${params.toString()}`, {
    method: "GET",
  });
}
