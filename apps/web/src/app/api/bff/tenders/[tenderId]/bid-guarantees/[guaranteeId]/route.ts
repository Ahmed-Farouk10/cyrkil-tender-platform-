import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; guaranteeId: string }> }
): Promise<NextResponse> {
  const { tenderId, guaranteeId } = await context.params;
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/bid-guarantees/${encodeURIComponent(guaranteeId)}`, { method: "PUT", body, idempotencyKey: request.headers.get("idempotency-key") });
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; guaranteeId: string }> }
): Promise<NextResponse> {
  const { tenderId, guaranteeId } = await context.params;
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/bid-guarantees/${encodeURIComponent(guaranteeId)}`, { method: "DELETE", idempotencyKey: request.headers.get("idempotency-key") });
}
