import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  const search = request.nextUrl.searchParams.toString();
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/document-versions/compare${search ? `?${search}` : ""}`, { method: "GET" });
}
