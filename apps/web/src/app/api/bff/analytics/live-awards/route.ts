import { NextResponse, type NextRequest } from "next/server";
import { iso3ToIso2 } from "@/lib/portalNormalize";
import { fetchAusTenderAwards } from "@/lib/portals/austender";
import {
  pickLocalizedText,
  sanitizePortalQuery,
} from "@/lib/livePortals";

export const dynamic = "force-dynamic";

const TIMEOUT_MS = 8_000;

export interface LiveMarketAwardItem {
  id: string;
  portal: "TED_EU" | "WORLD_BANK" | "AUSTENDER_AU";
  notice_ref: string;
  title: string;
  buyer_name: string;
  country: string;
  winner_name: string | null;
  awarded_value: string | null;
  /** ISO 4217, where the feed publishes it. */
  currency?: string | null;
  published_on: string | null;
  official_url: string;
  reason_disclosure: string;
}

async function fetchTedLiveAwards(q: string, limit: number): Promise<LiveMarketAwardItem[]> {
  const yearStart = `${new Date().getUTCFullYear()}0101`;
  const clauses = [`notice-type = can-standard`, `PD >= ${yearStart}`];
  if (q && q.toLowerCase() !== "all") {
    clauses.unshift(`TI ~ "${q}"`);
  }
  const expr = `${clauses.join(" AND ")} SORT BY PD DESC`;

  const res = await fetch("https://api.ted.europa.eu/v3/notices/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      query: expr,
      fields: [
        "publication-number",
        "notice-title",
        "buyer-name",
        "buyer-country",
        "publication-date",
        "winner-name",
        "result-value-lot",
        "links",
      ],
      page: 1,
      limit,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`TED awards returned ${res.status}`);

  const data = (await res.json()) as { notices?: Array<Record<string, unknown>> };
  return (data.notices ?? []).map((n) => {
    const pubNum = String(n["publication-number"] ?? "TED-AWD");
    const rawC = Array.isArray(n["buyer-country"]) ? String(n["buyer-country"][0] ?? "") : "";
    const links = n["links"] as { html?: Record<string, string> } | undefined;
    const rawVal = Array.isArray(n["result-value-lot"]) ? n["result-value-lot"][0] : null;
    return {
      id: `ted-awd-${pubNum}`,
      portal: "TED_EU",
      notice_ref: pubNum,
      title:
        pickLocalizedText(n["notice-title"] as Record<string, unknown>) ??
        `EU TED Award ${pubNum}`,
      buyer_name:
        pickLocalizedText(n["buyer-name"] as Record<string, unknown>) ??
        "EU Contracting Authority",
      country: iso3ToIso2(rawC) ?? (rawC || "EU"),
      winner_name: pickLocalizedText(n["winner-name"] as Record<string, unknown>),
      awarded_value: rawVal != null ? String(rawVal) : null,
      published_on:
        typeof n["publication-date"] === "string"
          ? n["publication-date"].slice(0, 10)
          : null,
      official_url:
        links?.html?.ENG ??
        `https://ted.europa.eu/en/notice/-/detail/${encodeURIComponent(pubNum)}`,
      reason_disclosure:
        "Award reasons not published in summary feed — inspect official notice",
    };
  });
}

async function fetchWorldBankAwards(q: string, limit: number): Promise<LiveMarketAwardItem[]> {
  const params = new URLSearchParams({
    format: "json",
    rows: String(limit),
    notice_type: "Contract Award",
    srt: "noticedate",
    order: "desc",
  });
  if (q && q.toLowerCase() !== "all") {
    params.set("qterm", q);
  }
  const res = await fetch(
    `https://search.worldbank.org/api/v2/procnotices?${params.toString()}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }
  );
  if (!res.ok) throw new Error(`World Bank awards returned ${res.status}`);

  const data = (await res.json()) as {
    procnotices?: Array<{
      id?: string;
      bid_reference_no?: string;
      project_name?: string;
      bid_description?: string;
      contact_organization?: string;
      project_ctry_code?: string;
      project_ctry_name?: string;
      submission_date?: string;
    }>;
  };
  return (data.procnotices ?? []).map((n) => {
    const id = String(n.id ?? "WB-AWD");
    return {
      id: `wb-awd-${id}`,
      portal: "WORLD_BANK",
      notice_ref: n.bid_reference_no?.trim() || id,
      title: n.bid_description?.trim() || n.project_name?.trim() || `World Bank Award ${id}`,
      buyer_name: n.contact_organization?.trim() || "World Bank Implementing Agency",
      country: n.project_ctry_code?.trim() || n.project_ctry_name?.slice(0, 16) || "INTL",
      winner_name: null,
      awarded_value: null,
      published_on: n.submission_date?.slice(0, 10) ?? null,
      official_url: `https://projects.worldbank.org/en/projects-operations/procurement-detail/${encodeURIComponent(id)}`,
      reason_disclosure:
        "Official evaluation summary inside World Bank notice",
    };
  });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const q = sanitizePortalQuery(request.nextUrl.searchParams.get("q") ?? "all") || "all";
  const [tedRes, wbRes, ausRes] = await Promise.allSettled([
    fetchTedLiveAwards(q, 5),
    fetchWorldBankAwards(q, 5),
    fetchAusTenderAwards(q, 5),
  ]);

  const tedItems = tedRes.status === "fulfilled" ? tedRes.value : [];
  const wbItems = wbRes.status === "fulfilled" ? wbRes.value : [];
  const ausItems = ausRes.status === "fulfilled" ? ausRes.value : [];
  const items = [...tedItems, ...wbItems, ...ausItems].sort((a, b) =>
    (b.published_on ?? "").localeCompare(a.published_on ?? "")
  );

  return NextResponse.json({
    query: q,
    total: items.length,
    items,
  });
}
