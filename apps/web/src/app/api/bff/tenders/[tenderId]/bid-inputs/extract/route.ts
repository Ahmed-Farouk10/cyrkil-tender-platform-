import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

/** Proposes bid inputs from the tender's documents. Every item is verified in core-api and stays NEEDS_REVIEW. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/bid-inputs/extract`, {
    method: "POST",
    idempotencyKey: request.headers.get("idempotency-key"),
  });
}
