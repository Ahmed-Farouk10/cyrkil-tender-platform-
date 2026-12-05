import { type NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";
import { fail } from "@/lib/documentIntake";

export const dynamic = "force-dynamic";

/** Asks core-api for a signed URL the browser can PUT one file to in storage. The file itself never passes here. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail(400, "INVALID_REQUEST", "Send the file name and size.");
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/documents/upload-url`, {
    method: "POST",
    body,
    idempotencyKey: request.headers.get("idempotency-key"),
  });
}
