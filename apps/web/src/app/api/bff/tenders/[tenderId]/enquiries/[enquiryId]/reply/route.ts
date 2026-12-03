import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; enquiryId: string }> }
): Promise<NextResponse> {
  const { tenderId, enquiryId } = await context.params;
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/enquiries/${encodeURIComponent(enquiryId)}/reply`, { method: "POST", body, idempotencyKey: request.headers.get("idempotency-key") });
}
