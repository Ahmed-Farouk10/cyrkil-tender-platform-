import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

/** Splits an uploaded document into passages and embeds them for question answering. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; documentId: string }> }
): Promise<NextResponse> {
  const { tenderId, documentId } = await context.params;
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/documents/${encodeURIComponent(documentId)}/index`,
    { method: "POST", idempotencyKey: request.headers.get("idempotency-key") }
  );
}
