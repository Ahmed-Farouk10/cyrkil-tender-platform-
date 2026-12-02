import { NextResponse, type NextRequest } from "next/server";
import { getAiWorkerBaseUrl, proxyCoreApiJson } from "@/lib/coreApi";
import type { LivePortalNotice } from "@/lib/types";

export const dynamic = "force-dynamic";

const AI_IMPORT_TIMEOUT_MS = 15_000;
const SYNTHETIC_DOC_ID = "55555555-5555-4555-8555-555555555501";

const COUNTRY_TZ: Record<string, string> = {
  FR: "Europe/Paris",
  DE: "Europe/Berlin",
  ES: "Europe/Madrid",
  IT: "Europe/Rome",
  BE: "Europe/Brussels",
  NL: "Europe/Amsterdam",
  PL: "Europe/Warsaw",
  SE: "Europe/Stockholm",
  FI: "Europe/Helsinki",
  NO: "Europe/Oslo",
  AT: "Europe/Vienna",
  PT: "Europe/Lisbon",
  IE: "Europe/Dublin",
  DK: "Europe/Copenhagen",
  CZ: "Europe/Prague",
  GR: "Europe/Athens",
  GB: "Europe/London",
  US: "America/New_York",
  CA: "America/Toronto",
  BR: "America/Sao_Paulo",
  MX: "America/Mexico_City",
  EG: "Africa/Cairo",
  MA: "Africa/Casablanca",
  KE: "Africa/Nairobi",
  NG: "Africa/Lagos",
  ZA: "Africa/Johannesburg",
  SA: "Asia/Riyadh",
  AE: "Asia/Dubai",
  TR: "Europe/Istanbul",
  IN: "Asia/Kolkata",
  CN: "Asia/Shanghai",
  JP: "Asia/Tokyo",
  KR: "Asia/Seoul",
  AU: "Australia/Sydney",
};

function parseDeadline(raw: string | null | undefined): {
  closingAtUtc: string | null;
  closingTimePublished: boolean;
  timezonePublished: boolean;
} {
  if (!raw || !raw.trim()) {
    return {
      closingAtUtc: null,
      closingTimePublished: false,
      timezonePublished: false,
    };
  }
  const s = raw.trim();
  const hasTime = /T\d{2}:\d{2}/.test(s);
  if (hasTime) {
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      return {
        closingAtUtc: parsed.toISOString(),
        closingTimePublished: true,
        timezonePublished: /(Z|[+-]\d{2}:?\d{2})$/i.test(s),
      };
    }
  }
  const dateOnlyMatch = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (dateOnlyMatch) {
    return {
      closingAtUtc: `${dateOnlyMatch[1]}T23:59:59Z`,
      closingTimePublished: false,
      timezonePublished: false,
    };
  }
  return {
    closingAtUtc: null,
    closingTimePublished: false,
    timezonePublished: false,
  };
}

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
  if (hsRes.status === "fulfilled" && hsRes.value) {
    if (typeof hsRes.value.proposed_hs_code === "string") {
      hsCode = hsRes.value.proposed_hs_code;
    }
    if (typeof hsRes.value.proposed_cpv_code === "string") {
      proposedCpv = hsRes.value.proposed_cpv_code;
    }
  }

  const dl = parseDeadline(notice.deadline);
  const country = (notice.country || "EU").slice(0, 2).toUpperCase();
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
      closing_at_utc: dl.closingAtUtc,
      buyer_timezone: COUNTRY_TZ[country] ?? "UTC",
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
