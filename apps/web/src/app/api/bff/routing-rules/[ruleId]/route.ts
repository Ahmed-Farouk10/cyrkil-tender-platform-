import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ ruleId: string }> }
): Promise<NextResponse> {
  const { ruleId } = await context.params;
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson(`/api/v1/saved-searches/routing-rules/${encodeURIComponent(ruleId)}`, {
    method: "PATCH",
    body,
    idempotencyKey: request.headers.get("idempotency-key"),
  });
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ ruleId: string }> }
): Promise<NextResponse> {
  const { ruleId } = await context.params;
  return proxyCoreApiJson(`/api/v1/saved-searches/routing-rules/${encodeURIComponent(ruleId)}`, {
    method: "DELETE",
    idempotencyKey: request.headers.get("idempotency-key"),
  });
}
