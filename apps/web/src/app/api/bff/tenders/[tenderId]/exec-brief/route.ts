import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

/** The brief, with the browser's registry and signal context passed through as the `context` query value. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  const query = new URLSearchParams();
  const raw = request.nextUrl.searchParams.get("context");
  if (raw) query.set("context", raw);
  const suffix = query.size > 0 ? `?${query}` : "";
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/exec-brief${suffix}`, { method: "GET" });
}
