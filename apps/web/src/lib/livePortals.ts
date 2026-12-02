import { countryToIso2, iso3ToIso2, parseDeadline } from "./portalNormalize";

export type LivePortalId = "TED_EU" | "BOAMP_FR" | "WORLD_BANK" | "SAM_GOV";

export const LIVE_PORTAL_IDS: readonly LivePortalId[] = [
  "TED_EU",
  "BOAMP_FR",
  "WORLD_BANK",
  "SAM_GOV",
];

export const LIVE_PORTAL_REF_PATTERNS: Record<LivePortalId, RegExp> = {
  TED_EU: /^\d{1,10}-\d{4}$/,
  BOAMP_FR: /^BOAMP-[A-Za-z0-9_-]{3,40}$/,
  WORLD_BANK: /^[A-Za-z0-9][A-Za-z0-9._/-]{1,95}$/,
  SAM_GOV: /^[A-Za-z0-9][A-Za-z0-9._/-]{1,95}$/,
};

export class PortalUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortalUnavailableError";
  }
}

export function parseImportRefInput(
  raw: unknown
): { portal: LivePortalId; external_ref: string } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.portal !== "string" || typeof obj.external_ref !== "string") {
    return null;
  }
  const portal = obj.portal.trim() as LivePortalId;
  const externalRef = obj.external_ref.trim();
  if (!LIVE_PORTAL_IDS.includes(portal)) {
    return null;
  }
  if (!LIVE_PORTAL_REF_PATTERNS[portal].test(externalRef)) {
    return null;
  }
  return { portal, external_ref: externalRef };
}

export interface LivePortalNotice {
  id: string;
  portal: LivePortalId;
  external_ref: string;
  title: string;
  description: string;
  buyer_name: string;
  country: string;
  cpv_codes: string[];
  published_on: string | null;
  deadline: string | null;
  official_url: string;
}

export interface LivePortalSearchResult {
  query: string;
  country: string;
  total_ted: number;
  total_boamp: number;
  total_worldbank: number;
  total_sam: number;
  checked_at_utc: string;
  items: LivePortalNotice[];
  sources: {
    ted: "ok" | "error" | "skipped";
    boamp: "ok" | "error" | "skipped";
    worldbank: "ok" | "error" | "skipped";
    sam: "ok" | "error" | "skipped";
  };
}

const UPSTREAM_TIMEOUT_MS = 8_000;

export const ISO2_TO_ISO3: Record<string, string> = {
  FR: "FRA",
  DE: "DEU",
  ES: "ESP",
  IT: "ITA",
  BE: "BEL",
  NL: "NLD",
  PL: "POL",
  SE: "SWE",
  FI: "FIN",
  NO: "NOR",
  AT: "AUT",
  PT: "PRT",
  IE: "IRL",
  DK: "DNK",
  CZ: "CZE",
  GR: "GRC",
};

export function sanitizePortalQuery(raw: string): string {
  return raw
    .replace(/["'\\();]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export function pickLocalizedText(
  field: Record<string, unknown> | string | undefined | null
): string | null {
  if (!field) return null;
  if (typeof field === "string") return field.trim() || null;

  for (const lang of ["eng", "ENG", "fra", "FRA"]) {
    const val = field[lang];
    if (typeof val === "string" && val.trim()) return val.trim();
    if (Array.isArray(val) && typeof val[0] === "string" && val[0].trim()) {
      return val[0].trim();
    }
  }

  for (const val of Object.values(field)) {
    if (typeof val === "string" && val.trim()) return val.trim();
    if (Array.isArray(val) && typeof val[0] === "string" && val[0].trim()) {
      return val[0].trim();
    }
  }
  return null;
}

async function fetchTedNotices(
  q: string,
  countryIso2: string,
  limit: number
): Promise<{ total: number; items: LivePortalNotice[] }> {
  const yearStart = `${new Date().getUTCFullYear()}0101`;
  const iso3 = ISO2_TO_ISO3[countryIso2];
  const isAll = !q || q.toLowerCase() === "all";

  const runTedQuery = async (expr: string) => {
    const res = await fetch("https://api.ted.europa.eu/v3/notices/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        query: expr,
        scope: "ACTIVE",
        fields: [
          "publication-number",
          "notice-title",
          "description-proc",
          "buyer-name",
          "buyer-country",
          "publication-date",
          "deadline-receipt-tender-date-lot",
          "classification-cpv",
          "links",
        ],
        page: 1,
        limit,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (!res.ok) throw new Error(`TED API returned ${res.status}`);
    return (await res.json()) as {
      totalNoticeCount?: number;
      notices?: Array<Record<string, unknown>>;
    };
  };

  const buildExpr = (mode: "TI" | "FT" | "CPV"): string => {
    const clauses: string[] = [];
    if (/^\d{1,10}-\d{4}$/.test(q)) {
      clauses.push(`publication-number = ${q}`);
      if (iso3) clauses.push(`buyer-country = ${iso3}`);
      return `${clauses.join(" AND ")} SORT BY PD DESC`;
    }
    if (!isAll) {
      if (mode === "CPV") {
        clauses.push(`classification-cpv = ${q.replace(/\D/g, "")}`);
      } else {
        clauses.push(`${mode} ~ "${q}"`);
      }
    }
    clauses.push(`PD >= ${yearStart}`);
    if (iso3) clauses.push(`buyer-country = ${iso3}`);
    return `${clauses.join(" AND ")} SORT BY PD DESC`;
  };

  let data = await runTedQuery(buildExpr("TI"));
  if (!isAll && (!data.notices || data.notices.length === 0)) {
    const digitsOnly = q.replace(/[-\s]/g, "");
    const isCpv = /^\d{6,8}$/.test(digitsOnly);
    data = await runTedQuery(buildExpr(isCpv ? "CPV" : "FT"));
  }

  const items: LivePortalNotice[] = (data.notices ?? []).map((n) => {
    const pubNum = String(n["publication-number"] ?? "TED-NOTICE");
    const rawCountries = Array.isArray(n["buyer-country"])
      ? n["buyer-country"].map(String)
      : [];
    const primaryIso3 = rawCountries[0] ?? "";
    const country = iso3ToIso2(primaryIso3) ?? (primaryIso3 || "EU");

    const title =
      pickLocalizedText(n["notice-title"] as Record<string, unknown>) ??
      `EU TED Notice ${pubNum}`;
    const description =
      pickLocalizedText(n["description-proc"] as Record<string, unknown>) ??
      title;
    const buyerName =
      pickLocalizedText(n["buyer-name"] as Record<string, unknown>) ??
      "EU Public Contracting Authority";

    const cpvs = Array.isArray(n["classification-cpv"])
      ? n["classification-cpv"].map(String).slice(0, 3)
      : [];

    const pubDate =
      typeof n["publication-date"] === "string"
        ? n["publication-date"].slice(0, 10)
        : null;

    const deadlines = Array.isArray(n["deadline-receipt-tender-date-lot"])
      ? n["deadline-receipt-tender-date-lot"].map(String)
      : [];

    const links = n["links"] as { html?: Record<string, string> } | undefined;
    const officialUrl =
      links?.html?.ENG ??
      links?.html?.FRA ??
      `https://ted.europa.eu/en/notice/-/detail/${encodeURIComponent(pubNum)}`;

    return {
      id: `ted-${pubNum}`,
      portal: "TED_EU",
      external_ref: pubNum,
      title,
      description,
      buyer_name: buyerName,
      country,
      cpv_codes: cpvs,
      published_on: pubDate,
      deadline: deadlines[0] ?? null,
      official_url: officialUrl,
    };
  });

  return {
    total: Number(data.totalNoticeCount ?? items.length),
    items,
  };
}

async function fetchBoampNotices(
  q: string,
  limit: number
): Promise<{ total: number; items: LivePortalNotice[] }> {
  const isAll = !q || q.toLowerCase() === "all";
  const params = new URLSearchParams({
    select:
      "idweb,objet,nomacheteur,dateparution,datelimitereponse,descripteur_libelle,url_avis",
    order_by: "dateparution DESC",
    limit: String(limit),
  });
  if (q.startsWith("BOAMP-")) {
    const idweb = q.slice("BOAMP-".length).replace(/"/g, "");
    params.set("where", `idweb="${idweb}"`);
  } else if (!isAll) {
    params.set("where", `search(objet,"${q}")`);
  }

  const res = await fetch(
    `https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records?${params.toString()}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    }
  );
  if (!res.ok) throw new Error(`BOAMP API returned ${res.status}`);

  const data = (await res.json()) as {
    total_count?: number;
    results?: Array<{
      idweb?: string;
      objet?: string;
      nomacheteur?: string;
      dateparution?: string;
      datelimitereponse?: string | null;
      descripteur_libelle?: string[] | null;
      url_avis?: string | null;
    }>;
  };

  const items: LivePortalNotice[] = (data.results ?? []).map((rec) => {
    const idweb = String(rec.idweb ?? "notice");
    const title = rec.objet?.trim() || `BOAMP Notice ${idweb}`;
    const cpvs = Array.isArray(rec.descripteur_libelle)
      ? rec.descripteur_libelle.slice(0, 3)
      : [];
    return {
      id: `boamp-${idweb}`,
      portal: "BOAMP_FR",
      external_ref: `BOAMP-${idweb}`,
      title,
      description: cpvs.length > 0 ? `${title} — ${cpvs.join(", ")}` : title,
      buyer_name: rec.nomacheteur?.trim() || "Acheteur Public (France)",
      country: "FR",
      cpv_codes: cpvs,
      published_on: rec.dateparution?.slice(0, 10) ?? null,
      deadline: rec.datelimitereponse ?? null,
      official_url:
        rec.url_avis?.trim() ||
        `https://www.boamp.fr/pages/avis/?q=idweb:${encodeURIComponent(idweb)}`,
    };
  });

  return {
    total: Number(data.total_count ?? items.length),
    items,
  };
}

async function fetchWorldBankNotices(
  q: string,
  countryIso2: string,
  limit: number
): Promise<{ total: number; items: LivePortalNotice[] }> {
  const isAll = !q || q.toLowerCase() === "all";

  const queryWb = async (withIfbFilter: boolean) => {
    const params = new URLSearchParams({
      format: "json",
      rows: String(limit),
      srt: "noticedate",
      order: "desc",
    });
    if (withIfbFilter) {
      params.set("notice_type", "Invitation for Bids");
    }
    if (!isAll) {
      params.set("qterm", q);
    }
    if (countryIso2 !== "ALL") {
      params.set("project_ctry_code", countryIso2);
    }

    const res = await fetch(
      `https://search.worldbank.org/api/v2/procnotices?${params.toString()}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      }
    );
    if (!res.ok) throw new Error(`World Bank API returned ${res.status}`);
    return (await res.json()) as {
      total?: number;
      procnotices?: Array<{
        id?: string;
        project_name?: string;
        bid_description?: string;
        bid_reference_no?: string;
        project_ctry_name?: string;
        project_ctry_code?: string;
        noticedate?: string;
        submission_date?: string;
        submission_deadline_date?: string;
        submission_deadline_time?: string;
        procurement_method_code?: string;
        procurement_group?: string;
        contact_organization?: string;
      }>;
    };
  };

  let data = await queryWb(true);
  if (!data.procnotices || data.procnotices.length === 0) {
    data = await queryWb(false);
  }

  const items: LivePortalNotice[] = (data.procnotices ?? []).map((n) => {
    const id = String(n.id ?? "WB");
    const ref = n.bid_reference_no?.trim() || id;
    const title =
      n.bid_description?.trim() ||
      n.project_name?.trim() ||
      `World Bank Notice ${id}`;
    const desc =
      n.project_name && n.bid_description
        ? `${n.project_name} — ${n.bid_description}`
        : title;
    const deadlineDate = n.submission_deadline_date?.slice(0, 10) ?? null;
    // World Bank publishes buyer-local time with no zone, so none is appended.
    const deadline =
      deadlineDate && n.submission_deadline_time
        ? `${deadlineDate}T${n.submission_deadline_time}:00`
        : deadlineDate;

    const ctry =
      countryIso2 !== "ALL"
        ? countryIso2
        : n.project_ctry_code?.trim() ||
          n.project_ctry_name?.slice(0, 16) ||
          "INTL";

    return {
      id: `wb-${id}`,
      portal: "WORLD_BANK",
      external_ref: ref,
      title,
      description: desc,
      buyer_name: n.contact_organization?.trim() || "World Bank Project Authority",
      country: ctry,
      cpv_codes: [n.procurement_method_code || n.procurement_group || "WB"].filter(
        Boolean
      ) as string[],
      published_on: n.submission_date?.slice(0, 10) ?? null,
      deadline,
      official_url: `https://projects.worldbank.org/en/projects-operations/procurement-detail/${encodeURIComponent(id)}`,
    };
  });

  return {
    total: Number(data.total ?? items.length),
    items,
  };
}

async function fetchSamGovNotices(
  q: string,
  limit: number
): Promise<{ total: number; items: LivePortalNotice[] }> {
  const isAll = !q || q.toLowerCase() === "all";
  const params = new URLSearchParams({
    index: "opp",
    is_active: "true",
    mode: "search",
    page: "0",
    size: String(limit),
  });
  if (!isAll) {
    params.set("q", q);
  }

  const res = await fetch(
    `https://sam.gov/api/prod/sgs/v1/search/?${params.toString()}`,
    {
      method: "GET",
      headers: {
        Accept: "application/hal+json, application/json, */*",
        "User-Agent": "Mozilla/5.0 (compatible; CYRKIL/1.0)",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    }
  );
  if (!res.ok) throw new Error(`SAM.gov API returned ${res.status}`);

  const data = (await res.json()) as {
    page?: { totalElements?: number };
    _embedded?: {
      results?: Array<{
        _id?: string;
        title?: string;
        solicitationNumber?: string;
        publishDate?: string;
        responseDate?: string | null;
        organizationHierarchy?: Array<{ name?: string }>;
        naics?: Array<{ code?: string }>;
      }>;
    };
  };

  const items: LivePortalNotice[] = (data._embedded?.results ?? []).map((r) => {
    const id = String(r._id ?? "sam");
    const title = r.title?.trim() || `SAM.gov Opportunity ${id}`;
    const org = r.organizationHierarchy?.[0]?.name?.trim() || "U.S. Federal Agency";
    const naicsCode = r.naics?.[0]?.code;
    return {
      id: `sam-${id}`,
      portal: "SAM_GOV",
      external_ref: r.solicitationNumber?.trim() || id.slice(0, 12),
      title,
      description: `${org} — ${title}`,
      buyer_name: org,
      country: "US",
      cpv_codes: naicsCode ? [`NAICS ${naicsCode}`] : ["US-FED"],
      published_on: r.publishDate?.slice(0, 10) ?? null,
      deadline: r.responseDate ?? null,
      official_url: `https://sam.gov/opp/${encodeURIComponent(id)}/view`,
    };
  });

  return {
    total: Number(data.page?.totalElements ?? items.length),
    items,
  };
}

export async function searchAllLivePortals(options: {
  q: string;
  country?: string;
  limit?: number;
}): Promise<LivePortalSearchResult> {
  const q = sanitizePortalQuery(options.q) || "all";
  const country = (options.country || "ALL").toUpperCase();
  const limit = Math.max(1, Math.min(options.limit ?? 10, 20));

  const isGlobal = country === "ALL";
  const isUs = country === "US";
  const isFr = country === "FR";
  const isEu = Boolean(ISO2_TO_ISO3[country]);

  const includeTed = isGlobal || isEu;
  const includeBoamp = isGlobal || isFr;
  const includeSam = isGlobal || isUs;
  const includeWb = isGlobal || (!isUs && !isEu);

  const activeCount = [includeTed, includeBoamp, includeSam, includeWb].filter(
    Boolean
  ).length;
  const perPortal = Math.max(2, Math.ceil(limit / Math.max(1, activeCount)));

  const [tedRes, boampRes, wbRes, samRes] = await Promise.allSettled([
    includeTed
      ? fetchTedNotices(q, country, perPortal)
      : Promise.resolve({ total: 0, items: [] as LivePortalNotice[] }),
    includeBoamp
      ? fetchBoampNotices(q, perPortal)
      : Promise.resolve({ total: 0, items: [] as LivePortalNotice[] }),
    includeWb
      ? fetchWorldBankNotices(q, country, perPortal)
      : Promise.resolve({ total: 0, items: [] as LivePortalNotice[] }),
    includeSam
      ? fetchSamGovNotices(q, perPortal)
      : Promise.resolve({ total: 0, items: [] as LivePortalNotice[] }),
  ]);

  const tedData =
    tedRes.status === "fulfilled"
      ? tedRes.value
      : { total: 0, items: [] as LivePortalNotice[] };
  const boampData =
    boampRes.status === "fulfilled"
      ? boampRes.value
      : { total: 0, items: [] as LivePortalNotice[] };
  const wbData =
    wbRes.status === "fulfilled"
      ? wbRes.value
      : { total: 0, items: [] as LivePortalNotice[] };
  const samData =
    samRes.status === "fulfilled"
      ? samRes.value
      : { total: 0, items: [] as LivePortalNotice[] };

  const items = [
    ...tedData.items,
    ...boampData.items,
    ...wbData.items,
    ...samData.items,
  ]
    .sort((a, b) => (b.published_on ?? "").localeCompare(a.published_on ?? ""))
    .slice(0, limit);

  return {
    query: q,
    country,
    total_ted: tedData.total,
    total_boamp: boampData.total,
    total_worldbank: wbData.total,
    total_sam: samData.total,
    checked_at_utc: new Date().toISOString(),
    items,
    sources: {
      ted: !includeTed
        ? "skipped"
        : tedRes.status === "fulfilled"
          ? "ok"
          : "error",
      boamp: !includeBoamp
        ? "skipped"
        : boampRes.status === "fulfilled"
          ? "ok"
          : "error",
      worldbank: !includeWb
        ? "skipped"
        : wbRes.status === "fulfilled"
          ? "ok"
          : "error",
      sam: !includeSam
        ? "skipped"
        : samRes.status === "fulfilled"
          ? "ok"
          : "error",
    },
  };
}

export async function fetchVerifiedPortalNotice(
  portal: LivePortalId,
  externalRef: string
): Promise<LivePortalNotice | null> {
  let result: { total: number; items: LivePortalNotice[] };
  try {
    switch (portal) {
      case "TED_EU":
        result = await fetchTedNotices(externalRef, "ALL", 10);
        break;
      case "BOAMP_FR":
        result = await fetchBoampNotices(externalRef, 10);
        break;
      case "WORLD_BANK":
        result = await fetchWorldBankNotices(externalRef, "ALL", 10);
        break;
      case "SAM_GOV":
        result = await fetchSamGovNotices(externalRef, 10);
        break;
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new PortalUnavailableError(`Official portal ${portal} unreachable: ${message}`);
  }

  return (
    result.items.find(
      (item) => item.portal === portal && item.external_ref === externalRef
    ) ?? null
  );
}

export interface TrustedImportClause {
  clause_ref: string;
  page_number: number;
  category: string;
  requirement_text: string;
  verbatim_quote: string;
  verification_status: "VERIFIED" | "NEEDS_REVIEW";
}

export function buildTrustedImportPayload(
  notice: LivePortalNotice,
  aiSignals?: {
    clauses?: TrustedImportClause[];
    hsCode?: string | null;
    proposedCpv?: string | null;
    hsVerification?: "VERIFIED" | "NEEDS_REVIEW";
  }
) {
  const dl = parseDeadline(notice.deadline);
  const country = countryToIso2(notice.country) ?? "ZZ";
  const sectorCode =
    notice.cpv_codes?.[0] || aiSignals?.proposedCpv || "UNCLASSIFIED";

  return {
    external_ref: notice.external_ref,
    source_portal: notice.portal,
    title: notice.title,
    description: notice.description ?? notice.title,
    buyer_name: notice.buyer_name,
    buyer_country: country,
    sector_code: sectorCode,
    hs_code: aiSignals?.hsCode ?? null,
    hs_verification_status: aiSignals?.hsVerification ?? "NEEDS_REVIEW",
    closing_at_utc: dl.closingAtUtc,
    buyer_timezone: null, // portals publish no IANA zone; never guess it from the country
    closing_time_published: dl.closingTimePublished,
    timezone_published: dl.timezonePublished,
    official_source_url: notice.official_url,
    clauses: aiSignals?.clauses ?? [],
  };
}
