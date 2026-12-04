import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; fieldId: string }> }
): Promise<NextResponse> {
  const { tenderId, fieldId } = await context.params;
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/sector-fields/${encodeURIComponent(fieldId)}/review`,
    { method: "POST", body, idempotencyKey: request.headers.get("idempotency-key") }
  );
}
