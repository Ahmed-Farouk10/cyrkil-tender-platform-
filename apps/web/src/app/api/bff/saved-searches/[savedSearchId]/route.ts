import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ savedSearchId: string }> }
): Promise<NextResponse> {
  const { savedSearchId } = await context.params;
  return proxyCoreApiJson(`/api/v1/saved-searches/${encodeURIComponent(savedSearchId)}`, {
    method: "DELETE",
    idempotencyKey: request.headers.get("idempotency-key"),
  });
}
