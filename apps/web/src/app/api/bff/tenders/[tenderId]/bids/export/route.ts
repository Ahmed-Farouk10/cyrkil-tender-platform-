import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  let body: unknown = { draft_preview: false };
  try {
    body = await request.json();
  } catch {
    body = { draft_preview: false };
  }
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/bids/export`,
    {
      method: "POST",
      body,
      idempotencyKey: request.headers.get("idempotency-key"),
    }
  );
}
