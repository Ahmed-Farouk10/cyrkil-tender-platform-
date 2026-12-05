import { NextResponse, type NextRequest } from "next/server";
import { buildCoreApiHeaders, getAiWorkerBaseUrl, getCoreApiBaseUrl, proxyCoreApiJson } from "@/lib/coreApi";
import { indexDocumentForQa } from "@/lib/documentIndex";

export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const AI_TIMEOUT_MS = 30_000;

const fail = (status: number, code: string, message: string) =>
  NextResponse.json({ detail: { code, message } }, { status });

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
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return fail(502, "CORE_API_UNREACHABLE", "The tender service did not answer.");
  }
  const doc = await uploaded.json().catch(() => null);
  if (!uploaded.ok) return NextResponse.json(doc ?? {}, { status: uploaded.status });

  const summary = {
    document_id: doc.document_id,
    filename: doc.filename,
    sha256: doc.sha256,
    text_source: doc.text_source,
    indexing: await indexDocumentForQa(tenderId, doc.document_id),
  };
  if (doc.items_extracted > 0) {
    return NextResponse.json({ ...summary, items_created: doc.items_extracted, already_extracted: true, provider: null });
  }

  const read = await proxyCoreApiJson("/extract/items", {
    method: "POST",
    baseUrl: getAiWorkerBaseUrl(),
    timeoutMs: AI_TIMEOUT_MS,
    body: { document_version_id: doc.document_version_id, source_pages: doc.pages },
  });
  if (!read.ok) return fail(502, "AI_UNAVAILABLE", "The document is saved, but its items could not be read.");
  const extraction = await read.json();

  const stored = await proxyCoreApiJson(`${base}/${encodeURIComponent(doc.document_id)}/items`, {
    method: "POST",
    body: { items: extraction.items, provider: extraction.provider },
    timeoutMs: 20_000,
  });
  if (!stored.ok) return stored;
  const result = await stored.json();
  return NextResponse.json({
    ...summary,
    items_created: result.items_created,
    already_extracted: result.already_extracted,
    provider: extraction.provider,
  });
}
