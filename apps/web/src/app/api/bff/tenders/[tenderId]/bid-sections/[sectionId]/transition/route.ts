import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; sectionId: string }> }
): Promise<NextResponse> {
  const { tenderId, sectionId } = await context.params;
  const body = await request.json();
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/bid-sections/${encodeURIComponent(sectionId)}/transition`,
    {
      method: "POST",
      body,
      idempotencyKey: request.headers.get("idempotency-key"),
    }
  );
}
