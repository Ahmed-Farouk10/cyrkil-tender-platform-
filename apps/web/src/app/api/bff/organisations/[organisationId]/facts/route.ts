import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ organisationId: string }> }
): Promise<NextResponse> {
  const { organisationId } = await context.params;
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson(`/api/v1/organisations/${encodeURIComponent(organisationId)}/facts`, {
    method: "POST",
    body,
    idempotencyKey: request.headers.get("idempotency-key"),
  });
}
