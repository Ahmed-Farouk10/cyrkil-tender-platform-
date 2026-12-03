import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; country: string }> }
): Promise<NextResponse> {
  const { tenderId, country } = await context.params;
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/origin-eligibility/${encodeURIComponent(country)}`, { method: "PUT", body, idempotencyKey: request.headers.get("idempotency-key") });
}
