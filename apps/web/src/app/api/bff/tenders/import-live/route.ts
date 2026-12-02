import { NextResponse, type NextRequest } from "next/server";
import { getAiWorkerBaseUrl, proxyCoreApiJson } from "@/lib/coreApi";
import { countryToIso2, parseDeadline } from "@/lib/portalNormalize";
import type { LivePortalNotice } from "@/lib/types";

export const dynamic = "force-dynamic";

const AI_IMPORT_TIMEOUT_MS = 15_000;
const SYNTHETIC_DOC_ID = "55555555-5555-4555-8555-555555555501";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const notice = (await request.json()) as LivePortalNotice;
  const sourceText = `${notice.title}. ${notice.description ?? ""}`.trim();
  const aiUrl = getAiWorkerBaseUrl();

  const [clausesRes, hsRes] = await Promise.allSettled([
    fetch(`${aiUrl}/extract/clauses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        document_version_id: SYNTHETIC_DOC_ID,
        source_pages: { 1: sourceText.slice(0, 3500) },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(AI_IMPORT_TIMEOUT_MS),
    }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${aiUrl}/extract/hs-match`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        document_version_id: SYNTHETIC_DOC_ID,
        page_number: 1,
        clause_ref: "Clause 1.1",
        verbatim_quote: notice.title.slice(0, 240),
        source_text: sourceText.slice(0, 3500),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(AI_IMPORT_TIMEOUT_MS),
    }).then((r) => (r.ok ? r.json() : null)),
  ]);

  let aiProvider = "fallback";
  const clauses: Array<{
    clause_ref: string;
    page_number: number;
    category: string;
    requirement_text: string;
    verbatim_quote: string;
    verification_status: "VERIFIED" | "NEEDS_REVIEW";
  }> = [];

  if (
    clausesRes.status === "fulfilled" &&
    clausesRes.value &&
    Array.isArray(clausesRes.value.clauses) &&
    clausesRes.value.clauses.length > 0
  ) {
    aiProvider = String(clausesRes.value.provider ?? "cloudflare");
    for (const c of clausesRes.value.clauses.slice(0, 6)) {
      clauses.push({
        clause_ref: String(c.clause_ref || "Clause 1.1"),
        page_number: Number(c.page_number) || 1,
        category: String(c.category || "TECHNICAL"),
        requirement_text: String(c.requirement_text || notice.title),
        verbatim_quote: String(c.verbatim_quote || notice.title),
        verification_status:
          c.verification_status === "VERIFIED" ? "VERIFIED" : "NEEDS_REVIEW",
      });
    }
  }

  let hsCode: string | null = null;
  let proposedCpv: string | null = null;
  let hsVerification: "VERIFIED" | "NEEDS_REVIEW" = "NEEDS_REVIEW";
  if (hsRes.status === "fulfilled" && hsRes.value) {
    if (typeof hsRes.value.proposed_hs_code === "string") {
      hsCode = hsRes.value.proposed_hs_code;
    }
    if (hsRes.value.verification_status === "VERIFIED") {
      hsVerification = "VERIFIED";
    }
    if (typeof hsRes.value.proposed_cpv_code === "string") {
      proposedCpv = hsRes.value.proposed_cpv_code;
    }
  }

  const dl = parseDeadline(notice.deadline);
  // "ZZ" is the ISO 3166 user-assigned code for an unknown country.
  const country = countryToIso2(notice.country) ?? "ZZ";
  const sectorCode =
    notice.cpv_codes?.[0] || proposedCpv || "UNCLASSIFIED";

  const coreResponse = await proxyCoreApiJson("/api/v1/tenders/import", {
    method: "POST",
    body: {
      external_ref: notice.external_ref,
      source_portal: notice.portal,
      title: notice.title,
      description: notice.description ?? notice.title,
      buyer_name: notice.buyer_name,
      buyer_country: country,
      sector_code: sectorCode,
      hs_code: hsCode,
      hs_verification_status: hsVerification,
      closing_at_utc: dl.closingAtUtc,
      buyer_timezone: null, // portals publish no IANA zone; never guess it from the country
      closing_time_published: dl.closingTimePublished,
      timezone_published: dl.timezonePublished,
      official_source_url: notice.official_url,
      clauses,
    },
    timeoutMs: 20_000,
  });

  if (!coreResponse.ok) {
    return coreResponse;
  }

  const imported = (await coreResponse.json()) as Record<string, unknown>;
  return NextResponse.json({
    ...imported,
    ai_provider: aiProvider,
  });
}
