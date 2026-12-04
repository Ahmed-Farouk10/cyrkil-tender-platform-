import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const q = request.nextUrl.searchParams.get("q") ?? "";
  return proxyCoreApiJson(`/api/v1/organisations/gleif/search?q=${encodeURIComponent(q)}`, { method: "GET" });
}
