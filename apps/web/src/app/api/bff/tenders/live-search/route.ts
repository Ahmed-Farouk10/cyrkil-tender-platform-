import { NextResponse, type NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const UPSTREAM_TIMEOUT_MS = 8_000;

const ISO2_TO_ISO3: Record<string, string> = {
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

const ISO3_TO_ISO2: Record<string, string> = Object.fromEntries(
  Object.entries(ISO2_TO_ISO3).map(([k, v]) => [v, k])
);

export interface LivePortalNotice {
  id: string;
  portal: "TED_EU" | "BOAMP_FR";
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

function sanitizeQuery(raw: string): string {
  return raw
    .replace(/["'\\();]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function pickLocalizedText(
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

    if (!res.ok) {
      throw new Error(`TED API returned ${res.status}`);
    }
    return (await res.json()) as {
      totalNoticeCount?: number;
      notices?: Array<Record<string, unknown>>;
    };
  };

  const buildExpr = (mode: "TI" | "FT" | "CPV"): string => {
    const clauses: string[] = [];
    if (!isAll) {
      if (mode === "CPV") {
        clauses.push(`classification-cpv = ${q.replace(/\D/g, "")}`);
      } else {
        clauses.push(`${mode} ~ "${q}"`);
      }
    }
    clauses.push(`PD >= ${yearStart}`);
    if (iso3) {
      clauses.push(`buyer-country = ${iso3}`);
    }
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
    const country = ISO3_TO_ISO2[primaryIso3] ?? (primaryIso3 || "EU");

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
  if (!isAll) {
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
  if (!res.ok) {
    throw new Error(`BOAMP API returned ${res.status}`);
  }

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

export async function GET(request: NextRequest): Promise<NextResponse> {
  const rawQ = request.nextUrl.searchParams.get("q") ?? "all";
  const q = sanitizeQuery(rawQ) || "all";
  const country = (
    request.nextUrl.searchParams.get("country") ?? "ALL"
  ).toUpperCase();
  const rawLimit = Number.parseInt(
    request.nextUrl.searchParams.get("limit") ?? "10",
    10
  );
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(rawLimit, 20))
    : 10;

  const includeBoamp = country === "ALL" || country === "FR";
  const tedLimit = includeBoamp ? Math.max(3, Math.ceil(limit * 0.65)) : limit;
  const boampLimit = includeBoamp ? Math.max(2, limit - tedLimit) : 0;

  const [tedResult, boampResult] = await Promise.allSettled([
    fetchTedNotices(q, country, tedLimit),
    includeBoamp
      ? fetchBoampNotices(q, boampLimit)
      : Promise.resolve({ total: 0, items: [] as LivePortalNotice[] }),
  ]);

  const tedData =
    tedResult.status === "fulfilled"
      ? tedResult.value
      : { total: 0, items: [] as LivePortalNotice[] };
  const boampData =
    boampResult.status === "fulfilled"
      ? boampResult.value
      : { total: 0, items: [] as LivePortalNotice[] };

  const items = [...tedData.items, ...boampData.items].sort((a, b) =>
    (b.published_on ?? "").localeCompare(a.published_on ?? "")
  );

  return NextResponse.json({
    query: q,
    country,
    total_ted: tedData.total,
    total_boamp: boampData.total,
    items,
    sources: {
      ted: tedResult.status === "fulfilled" ? "ok" : "error",
      boamp: !includeBoamp
        ? "skipped"
        : boampResult.status === "fulfilled"
          ? "ok"
          : "error",
    },
  });
}
