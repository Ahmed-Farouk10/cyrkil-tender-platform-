import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; requirementId: string }> }
): Promise<NextResponse> {
  const { tenderId, requirementId } = await context.params;
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/requirements/${encodeURIComponent(requirementId)}/check`, { method: "POST", body, idempotencyKey: request.headers.get("idempotency-key") });
}
