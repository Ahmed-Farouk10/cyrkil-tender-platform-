import { NextResponse, type NextRequest } from "next/server";
import { buildCoreApiHeaders, getCoreApiBaseUrl } from "@/lib/coreApi";
import { indexDocumentForQa } from "@/lib/documentIndex";

export const dynamic = "force-dynamic";
// Scanned documents are read by OCR on the server, which can take a few minutes.
export const maxDuration = 300;

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_CHANGE_NOTE_CHARS = 500;

const fail = (status: number, code: string, message: string) =>
  NextResponse.json({ detail: { code, message } }, { status });

/**
 * Records an uploaded file as the next version of a document. The browser sends multipart (file and change_note);
 * the file goes to core-api as the raw body, and the note travels percent-encoded in a header, not in the URL.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string; documentId: string }> }
): Promise<NextResponse> {
  const { tenderId, documentId } = await context.params;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES + 64 * 1024) {
    return fail(413, "DOCUMENT_TOO_LARGE", "The file is larger than 4 MB.");
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const note = String(form?.get("change_note") ?? "").trim();
  if (!(file instanceof File)) return fail(400, "FILE_REQUIRED", "Attach one file.");
  if (file.size > MAX_UPLOAD_BYTES) return fail(413, "DOCUMENT_TOO_LARGE", "The file is larger than 4 MB.");
  if (!note || note.length > MAX_CHANGE_NOTE_CHARS) {
    return fail(422, "CHANGE_NOTE_REQUIRED", "Describe the change in 1 to 500 characters.");
  }

  const key = request.headers.get("idempotency-key");
  if (!key) return fail(400, "IDEMPOTENCY_KEY_REQUIRED", "The request needs an Idempotency-Key.");

  const path = `/api/v1/tenders/${encodeURIComponent(tenderId)}/documents/${encodeURIComponent(documentId)}/versions`;
  let uploaded: Response;
  try {
    uploaded = await fetch(`${await getCoreApiBaseUrl()}${path}?filename=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: {
        ...(await buildCoreApiHeaders({
          includeIdempotency: true,
          idempotencyKey: key,
          contentType: "application/octet-stream",
        })),
        "X-Change-Note": encodeURIComponent(note),
      },
      body: await file.arrayBuffer(),
      cache: "no-store",
      signal: AbortSignal.timeout(280_000),
    });
  } catch {
    return fail(502, "CORE_API_UNREACHABLE", "The tender service did not answer.");
  }
  const body = await uploaded.json().catch(() => ({}));
  if (uploaded.ok && body.file_document_id) {
    body.indexing = await indexDocumentForQa(tenderId, body.file_document_id);
  }
  return NextResponse.json(body, { status: uploaded.status });
}
