import { type NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";
import { fail } from "@/lib/documentIntake";
import { indexDocumentForQa } from "@/lib/documentIndex";

export const dynamic = "force-dynamic";
// Scanned documents are read by OCR on the server, which can take a few minutes.
export const maxDuration = 300;

/** Records a file the browser already put in storage as the next version of a document. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; documentId: string }> }
): Promise<NextResponse> {
  const { tenderId, documentId } = await context.params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail(400, "INVALID_REQUEST", "Send the uploaded file's details.");
  const path = `/api/v1/tenders/${encodeURIComponent(tenderId)}/documents/${encodeURIComponent(documentId)}/versions/from-storage`;
  const stored = await proxyCoreApiJson(path, {
    method: "POST",
    timeoutMs: 280_000,
    body,
    idempotencyKey: request.headers.get("idempotency-key"),
  });
  if (!stored.ok) return stored;
  const version = await stored.json();
  if (version.file_document_id) {
    version.indexing = await indexDocumentForQa(tenderId, version.file_document_id);
  }
  return NextResponse.json(version);
}
