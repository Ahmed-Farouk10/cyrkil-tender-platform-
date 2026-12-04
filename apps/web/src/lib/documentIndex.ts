import { proxyCoreApiJson } from "@/lib/coreApi";

/**
 * Splits a saved document into passages for question answering. Runs after the upload; a failure here never
 * fails the upload, the document stays saved and can be indexed again.
 */
export async function indexDocumentForQa(
  tenderId: string,
  documentId: string
): Promise<"INDEXED" | "NOT_INDEXED"> {
  // A fresh key per call: core-api only requires the header, and re-indexing skips passages already embedded.
  const indexed = await proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/documents/${encodeURIComponent(documentId)}/index`,
    { method: "POST", idempotencyKey: crypto.randomUUID(), timeoutMs: 20_000 }
  );
  return indexed.ok ? "INDEXED" : "NOT_INDEXED";
}
