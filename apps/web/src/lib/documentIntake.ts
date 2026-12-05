import { NextResponse } from "next/server";
import { getAiWorkerBaseUrl, proxyCoreApiJson } from "@/lib/coreApi";
import { indexDocumentForQa } from "@/lib/documentIndex";

const AI_TIMEOUT_MS = 30_000;

/** The core-api answer once a document's bytes are stored and its text is read. */
export interface StoredDocument {
  document_id: string;
  document_version_id: string;
  filename: string;
  sha256: string;
  pages: Record<string, string>;
  text_source: string;
  items_extracted: number;
}

export const fail = (status: number, code: string, message: string) =>
  NextResponse.json({ detail: { code, message } }, { status });

/**
 * Indexes a stored document for Q&A, has the AI worker read its items, and stores those with citations.
 * Shared by every upload route, so direct and large (storage) uploads read a document the same way.
 */
export async function intakeStoredDocument(
  tenderId: string,
  base: string,
  doc: StoredDocument
): Promise<NextResponse> {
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
