import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; sectionId: string }> }
): Promise<NextResponse> {
  const { tenderId, sectionId } = await context.params;
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/bid-sections/${encodeURIComponent(sectionId)}/reviewer`, { method: "PUT", body, idempotencyKey: request.headers.get("idempotency-key") });
}
