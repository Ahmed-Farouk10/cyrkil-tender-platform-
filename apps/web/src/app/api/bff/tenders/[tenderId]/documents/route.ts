import { type NextRequest, NextResponse } from "next/server";
import { buildCoreApiHeaders, getCoreApiBaseUrl } from "@/lib/coreApi";
import { fail, intakeStoredDocument } from "@/lib/documentIntake";

export const dynamic = "force-dynamic";
// Scanned documents are read by OCR on the server, which can take a few minutes.
export const maxDuration = 300;

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Stores the user's tender document in core-api, has the AI worker read items, and stores those with citations. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  // Checked before the body is buffered; the file check below covers a missing or wrong length.
  if (Number(request.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES + 64 * 1024) {
    return fail(413, "DOCUMENT_TOO_LARGE", "The file is larger than 4 MB.");
  }
  const file = (await request.formData().catch(() => null))?.get("file");
  if (!(file instanceof File)) return fail(400, "FILE_REQUIRED", "Attach one file.");
  if (file.size > MAX_UPLOAD_BYTES) return fail(413, "DOCUMENT_TOO_LARGE", "The file is larger than 4 MB.");

  const base = `/api/v1/tenders/${encodeURIComponent(tenderId)}/documents`;
  let uploaded: Response;
  try {
    uploaded = await fetch(`${await getCoreApiBaseUrl()}${base}?filename=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: await buildCoreApiHeaders({ includeIdempotency: true, contentType: "application/octet-stream" }),
      body: await file.arrayBuffer(),
      cache: "no-store",
      signal: AbortSignal.timeout(280_000),
    });
  } catch {
    return fail(502, "CORE_API_UNREACHABLE", "The tender service did not answer.");
  }
  const doc = await uploaded.json().catch(() => null);
  if (!uploaded.ok) return NextResponse.json(doc ?? {}, { status: uploaded.status });
  return intakeStoredDocument(tenderId, base, doc);
}
