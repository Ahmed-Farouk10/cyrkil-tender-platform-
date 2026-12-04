import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

/** A person confirms one proposed bid input. Recorded in the audit log. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; extractionId: string; itemKey: string }> }
): Promise<NextResponse> {
  const { tenderId, extractionId, itemKey } = await context.params;
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/bid-inputs/${encodeURIComponent(extractionId)}/items/${encodeURIComponent(itemKey)}/confirm`,
    { method: "POST", idempotencyKey: request.headers.get("idempotency-key") }
  );
}
