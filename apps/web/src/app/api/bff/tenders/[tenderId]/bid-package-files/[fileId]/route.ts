import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; fileId: string }> }
): Promise<NextResponse> {
  const { tenderId, fileId } = await context.params;
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/bid-package-files/${encodeURIComponent(fileId)}`, { method: "PUT", body, idempotencyKey: request.headers.get("idempotency-key") });
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; fileId: string }> }
): Promise<NextResponse> {
  const { tenderId, fileId } = await context.params;
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/bid-package-files/${encodeURIComponent(fileId)}`, { method: "DELETE", idempotencyKey: request.headers.get("idempotency-key") });
}
