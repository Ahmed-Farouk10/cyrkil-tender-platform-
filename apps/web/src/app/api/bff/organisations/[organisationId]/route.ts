import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ organisationId: string }> }
): Promise<NextResponse> {
  const { organisationId } = await context.params;
  return proxyCoreApiJson(`/api/v1/organisations/${encodeURIComponent(organisationId)}`, { method: "GET" });
}
