import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ organisationId: string; factId: string }> }
): Promise<NextResponse> {
  const { organisationId, factId } = await context.params;
  return proxyCoreApiJson(
    `/api/v1/organisations/${encodeURIComponent(organisationId)}/facts/${encodeURIComponent(factId)}/confirm`,
    { method: "POST", body: {}, idempotencyKey: request.headers.get("idempotency-key") }
  );
}
