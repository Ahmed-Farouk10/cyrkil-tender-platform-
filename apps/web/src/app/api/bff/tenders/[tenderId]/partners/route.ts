import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  const body = (await request.json()) as unknown;
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/partners`,
    {
      method: "POST",
      body,
      idempotencyKey: request.headers.get("idempotency-key"),
    }
  );
}
