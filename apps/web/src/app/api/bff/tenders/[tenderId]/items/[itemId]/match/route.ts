import { NextResponse, type NextRequest } from "next/server";
import { getAiWorkerBaseUrl, proxyCoreApiJson } from "@/lib/coreApi";
import type { TenderItemsResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Asks the AI worker for an HS code from the stored item, then records it as a proposal. */
export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ tenderId: string; itemId: string }> }
): Promise<NextResponse> {
  const { tenderId, itemId } = await context.params;
  const base = `/api/v1/tenders/${encodeURIComponent(tenderId)}/items`;
  const listed = await proxyCoreApiJson(base, { method: "GET" });
  if (!listed.ok) return listed;
  const data = (await listed.json()) as TenderItemsResponse;
  const item = data.items.find((i) => i.id === itemId);
  if (!item) return NextResponse.json({ detail: { code: "ITEM_NOT_FOUND" } }, { status: 404 });

  const citation = item.fields.description?.citation;
  const quotes = [...item.specifications, ...item.certificates].map((f) => f.citation?.verbatim_quote ?? "");
  const matched = await proxyCoreApiJson("/extract/hs-match", {
    method: "POST",
    baseUrl: getAiWorkerBaseUrl(),
    timeoutMs: 25_000,
    body: {
      document_version_id: citation?.document_version_id ?? data.tender_version_id,
      page_number: citation?.page ?? 1,
      clause_ref: citation?.clause_ref ?? item.item_code,
      verbatim_quote: (citation?.verbatim_quote ?? item.description).slice(0, 2000),
      source_text: [item.description, ...new Set(quotes)].filter(Boolean).join("\n").slice(0, 3500),
      requirements: [
        ...new Set([...item.required_certs, ...item.certificates.map((c) => c.value), ...item.specifications.map((s) => s.value)]),
      ].slice(0, 200),
    },
  });
  if (!matched.ok) {
    return NextResponse.json({ detail: { code: "AI_UNAVAILABLE" } }, { status: 502 });
  }
  const match = (await matched.json()) as Record<string, unknown>;
  return proxyCoreApiJson(`${base}/${encodeURIComponent(itemId)}/match`, {
    method: "POST",
    body: {
      proposed_hs_code: match.proposed_hs_code ?? null,
      proposed_cpv_code: match.proposed_cpv_code ?? null,
      confidence: match.confidence,
      verbatim_quote: match.verbatim_quote,
      rationale: match.rationale,
      matched_because: match.matched_because ?? [],
      missing_for_compliance: match.missing_for_compliance ?? [],
      provider: String(match.provider ?? "ai-worker"),
    },
  });
}
