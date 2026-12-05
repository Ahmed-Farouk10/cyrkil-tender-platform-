import { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await context.params;
  if (path.length !== 0 && (path.length !== 2 || path[0] !== "nodes" || !/^[a-z-]+:[0-9a-f-]{36}$/.test(path[1]))) return NextResponse.json({ detail: "Not found" }, { status: 404 });
  const query = new URLSearchParams();
  for (const key of ["buyer", "country", "cpv"]) { const value = request.nextUrl.searchParams.get(key); if (value) query.set(key, value); }
  return proxyCoreApiJson(`/api/v1/network${path.length ? `/nodes/${encodeURIComponent(path[1])}` : ""}${query.size ? `?${query}` : ""}`, { method: "GET" });
}
