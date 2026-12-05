import { type NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";
import { fail, intakeStoredDocument, type StoredDocument } from "@/lib/documentIntake";

export const dynamic = "force-dynamic";
// Scanned documents are read by OCR on the server, which can take a few minutes.
export const maxDuration = 300;

/** Stores a file the browser already put in storage (see upload-url), then reads it like any other upload. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail(400, "INVALID_REQUEST", "Send the uploaded file's details.");
  const base = `/api/v1/tenders/${encodeURIComponent(tenderId)}/documents`;
  const stored = await proxyCoreApiJson(`${base}/from-storage`, {
    method: "POST",
    timeoutMs: 280_000,
    body,
    idempotencyKey: request.headers.get("idempotency-key"),
  });
  if (!stored.ok) return stored;
  const doc = (await stored.json()) as StoredDocument;
  return intakeStoredDocument(tenderId, base, doc);
}
