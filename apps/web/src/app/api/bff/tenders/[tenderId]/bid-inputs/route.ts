import type { NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

/** The latest proposed bid inputs of the tender, or null. Nothing here feeds the bid card. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/bid-inputs`, { method: "GET" });
}
