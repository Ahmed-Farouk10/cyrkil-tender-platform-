import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

/** A person confirms an answer. Recorded in the audit log. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; answerId: string }> }
): Promise<NextResponse> {
  const { tenderId, answerId } = await context.params;
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/ask/${encodeURIComponent(answerId)}/confirm`,
    { method: "POST", idempotencyKey: request.headers.get("idempotency-key") }
  );
}
