import { PAGE_SIZE, pageCacheKey, pagingParam, type PageablePortal } from "./livePaging";
import {
  boampItemFacts,
  samItemFacts,
  TED_ITEM_FIELDS,
  tedItemFacts,
  type DeliveryPlace,
  type NoticeItem,
  type SamPlace,
} from "./portalItems";
import { countryToIso2, iso2ToIso3, iso3ToIso2, parseDeadline } from "./portalNormalize";
import { countryFromName } from "./regions";
import { cpvPrefixesForSector, foldText, noticeMatchesSector, sectorById } from "./sectors";
import { fetchProzorroNotice, lookupProzorroUpdates, searchProzorro } from "./portals/prozorro";
import { fetchSecopNotice, lookupSecopUpdates, searchSecop } from "./portals/secop";
import { fetchDncpNotice, lookupDncpUpdates, searchDncp } from "./portals/dncp";
import { fetchCanadaBuysNotice, searchCanadaBuys } from "./portals/canadabuys";
import { fetchIdbNotice, searchIdb } from "./portals/idb";
import { sourcesForCountry } from "./sourceRegistry";
import {
  fetchUkContractsFinderNotice,
  lookupUkContractsFinderUpdates,
  searchUkContractsFinder,
} from "./portals/ukContractsFinder";

export type LivePortalId =
  | "TED_EU"
  | "BOAMP_FR"
  | "WORLD_BANK"
  | "SAM_GOV"
  | "UK_CONTRACTS_FINDER"
  | "PROZORRO_UA"
  | "SECOP_CO"
  | "DNCP_PY"
  | "CANADABUYS_CA"
  | "IDB";

export const LIVE_PORTAL_IDS: readonly LivePortalId[] = [
  "TED_EU",
  "BOAMP_FR",
  "WORLD_BANK",
  "SAM_GOV",
  "UK_CONTRACTS_FINDER",
  "PROZORRO_UA",
  "SECOP_CO",
  "DNCP_PY",
  "CANADABUYS_CA",
  "IDB",
];

export const LIVE_PORTAL_REF_PATTERNS: Record<LivePortalId, RegExp> = {
  TED_EU: /^\d{1,10}-\d{4}$/,
  BOAMP_FR: /^BOAMP-[A-Za-z0-9_-]{3,40}$/,
  WORLD_BANK: /^[A-Za-z0-9][A-Za-z0-9._/-]{1,95}$/,
  SAM_GOV: /^[A-Za-z0-9][A-Za-z0-9._/-]{1,95}$/,
  UK_CONTRACTS_FINDER: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  PROZORRO_UA: /^[0-9a-f]{32}$/i,
  SECOP_CO: /^CO1\.[A-Z]{2,6}\.\d{1,12}$/,
  DNCP_PY: /^ocds-[0-9a-z]{4,12}-\d{1,12}-\d{1,4}$/,
  CANADABUYS_CA: /^[A-Za-z0-9][A-Za-z0-9._:/-]{1,95}$/,
  IDB: /^\d{1,10}$/,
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
  /** Lots/items, places and eligibility text; only read when one notice is fetched by reference. */
  items?: NoticeItem[];
  delivery_places?: DeliveryPlace[];
  eligibility?: string[];
}

export interface LivePortalSearchResult {
  query: string;
  country: string;
  total_ted: number;
  total_boamp: number;
  total_worldbank: number;
  total_sam: number;
  total_ukcf: number;
  total_prozorro: number;
  total_secop: number;
  total_dncp: number;
  total_canadabuys: number;
  total_idb: number;
  checked_at_utc: string;
  items: LivePortalNotice[];
  sources: {
    ted: "ok" | "error" | "skipped";
    boamp: "ok" | "error" | "skipped";
    worldbank: "ok" | "error" | "skipped";
    sam: "ok" | "error" | "skipped";
    ukcf: "ok" | "error" | "skipped";
    prozorro: "ok" | "error" | "skipped";
    secop: "ok" | "error" | "skipped";
    dncp: "ok" | "error" | "skipped";
    canadabuys: "ok" | "error" | "skipped";
    idb: "ok" | "error" | "skipped";
  };
  /** Why a source is "error", where the reason is ours to state (e.g. missing configuration). */
  source_reasons?: { sam?: string };
  /** ISO time SAM.gov calls resume, set only while its quota pause is active. */
  sam_available_at?: string;
}

const UPSTREAM_TIMEOUT_MS = 8_000;
const SAM_KEY_MISSING = "SAM_GOV_API_KEY not configured";
const SAM_LOOKBACK_DAYS = 90;
const CACHE_TTL_MS = 60_000;
/** SAM.gov keys allow very few calls a day, so its results are kept for an hour. */
const SAM_CACHE_TTL_MS = 3_600_000;
const CACHE_MAX_ENTRIES = 100;

/** Strict per-attempt timeout; one jittered retry on network errors, 429 and 5xx (429 only when `retry429`). */
export async function portalFetch(url: string, init: RequestInit, retry429 = true): Promise<Response> {
  const attempt = () =>
    fetch(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  try {
    const res = await attempt();
    if (res.status < 500 && (res.status !== 429 || !retry429)) return res;
  } catch {
    // network error or timeout: fall through to the single retry
  }
  await new Promise((resolve) => setTimeout(resolve, 200 + Math.random() * 400));
  return attempt();
}

export interface PortalPage {
  total: number;
  items: LivePortalNotice[];
}

interface CacheEntry {
  at: number;
  page: Promise<PortalPage>;
}

// shortcut: per-instance cache, move to a shared cache if traffic grows
const searchCache = new Map<string, CacheEntry>();

/** Caches the promise, so concurrent identical searches share one upstream call. Failures are evicted. */
function cachedSearch(key: string, load: () => Promise<PortalPage>, ttlMs = CACHE_TTL_MS): CacheEntry {
  const hit = searchCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit;
  searchCache.delete(key);
  if (searchCache.size >= CACHE_MAX_ENTRIES) {
    searchCache.delete(searchCache.keys().next().value!);
  }
  const entry = { at: Date.now(), page: load() };
  searchCache.set(key, entry);
  entry.page.catch(() => {
    if (searchCache.get(key) === entry) searchCache.delete(key);
  });
  return entry;
}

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
  BG: "BGR",
  CY: "CYP",
  EE: "EST",
  HR: "HRV",
  HU: "HUN",
  LT: "LTU",
  LU: "LUX",
  LV: "LVA",
  MT: "MLT",
  RO: "ROU",
  SI: "SVN",
  SK: "SVK",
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

function tedUrl(notice: Record<string, unknown>, pubNum: string): string {
  const links = notice["links"] as { html?: Record<string, string> } | undefined;
  return (
    links?.html?.ENG ??
    links?.html?.FRA ??
    `https://ted.europa.eu/en/notice/-/detail/${encodeURIComponent(pubNum)}`
  );
}

async function fetchTedNotices(
  q: string,
  countryIso2: string,
  limit: number,
  sector = "",
  countries: string[] = [],
  page = 1
): Promise<{ total: number; items: LivePortalNotice[] }> {
  const yearStart = `${new Date().getUTCFullYear()}0101`;
  const iso3 = ISO2_TO_ISO3[countryIso2];
  const isAll = !q || q.toLowerCase() === "all";
  const byReference = /^\d{1,10}-\d{4}$/.test(q);

  const runTedQuery = async (expr: string) => {
    const res = await portalFetch("https://api.ted.europa.eu/v3/notices/search", {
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
          "notice-type",
          ...(byReference ? TED_ITEM_FIELDS : []),
        ],
        page: pagingParam("TED_EU", page, limit).value,
        limit,
      }),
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
    // A prefix shorter than a full code takes TED's wildcard: 2444 -> 2444*.
    const cpv = cpvPrefixesForSector(sector).map((prefix) => `classification-cpv = ${prefix}*`);
    if (cpv.length > 0) clauses.push(`(${cpv.join(" OR ")})`);
    if (countries.length > 0) clauses.push(`buyer-country IN (${countries.map(iso2ToIso3).filter(Boolean).join(" ")})`);
    clauses.push(`PD >= ${yearStart}`);
    if (iso3) clauses.push(`buyer-country = ${iso3}`);
    return `${clauses.join(" AND ")} SORT BY PD DESC`;
  };

  let data = await runTedQuery(buildExpr("TI"));
  // Only the first page falls back to the other query: a later page of it would mix two result sets.
  if (page === 1 && !isAll && (!data.notices || data.notices.length === 0)) {
    const digitsOnly = q.replace(/[-\s]/g, "");
    const isCpv = /^\d{6,8}$/.test(digitsOnly);
    data = await runTedQuery(buildExpr(isCpv ? "CPV" : "FT"));
  }

  // can-* is a contract award notice: live search lists open tenders only.
  const openNotices = (data.notices ?? []).filter((n) => !String(n["notice-type"] ?? "").startsWith("can-"));
  const items: LivePortalNotice[] = openNotices.map((n) => {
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

    const officialUrl = tedUrl(n, pubNum);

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
      ...(byReference ? tedItemFacts(n) : {}),
    };
  });

  return {
    total: Number(data.totalNoticeCount ?? items.length),
    items,
  };
}

async function fetchBoampNotices(
  q: string,
  limit: number,
  page = 1
): Promise<{ total: number; items: LivePortalNotice[] }> {
  const isAll = !q || q.toLowerCase() === "all";
  const byReference = q.startsWith("BOAMP-");
  const params = new URLSearchParams({
    select: `idweb,nature,objet,nomacheteur,dateparution,datelimitereponse,descripteur_libelle,url_avis${byReference ? ",donnees" : ""}`,
    order_by: "dateparution DESC",
    limit: String(limit),
    offset: String(pagingParam("BOAMP_FR", page, limit).value),
  });
  if (byReference) {
    const idweb = q.slice("BOAMP-".length).replace(/"/g, "");
    params.set("where", `idweb="${idweb}"`);
  } else if (!isAll) {
    params.set("where", `search(objet,"${q}")`);
  }

  const res = await portalFetch(
    `https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records?${params.toString()}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
    }
  );
  if (!res.ok) throw new Error(`BOAMP API returned ${res.status}`);

  const data = (await res.json()) as {
    total_count?: number;
    results?: Array<{
      idweb?: string;
      nature?: string;
      objet?: string;
      nomacheteur?: string;
      dateparution?: string;
      datelimitereponse?: string | null;
      descripteur_libelle?: string[] | null;
      url_avis?: string | null;
      donnees?: string | null;
    }>;
  };

  // ATTRIBUTION is the award of a tender, not an open one.
  const openRecords = (data.results ?? []).filter((rec) => rec.nature !== "ATTRIBUTION");
  const items: LivePortalNotice[] = openRecords.map((rec) => {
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
      ...(byReference ? boampItemFacts(rec.donnees) : {}),
    };
  });

  return {
    total: Number(data.total_count ?? items.length),
    items,
  };
}

interface WorldBankNotice {
  id?: string;
  notice_type?: string;
  project_id?: string;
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
}

/** World Bank publishes buyer-local time with no zone, so none is appended. */
function worldBankDeadline(n: WorldBankNotice): string | null {
  const date = n.submission_deadline_date?.slice(0, 10) ?? null;
  return date && n.submission_deadline_time ? `${date}T${n.submission_deadline_time}:00` : date;
}

function worldBankUrl(id: string): string {
  return `https://projects.worldbank.org/en/projects-operations/procurement-detail/${encodeURIComponent(id)}`;
}

async function fetchWorldBankNotices(
  q: string,
  countryIso2: string,
  limit: number,
  countries: string[] = [],
  page = 1
): Promise<{ total: number; items: LivePortalNotice[] }> {
  const isAll = !q || q.toLowerCase() === "all";

  const queryWb = async (withIfbFilter: boolean) => {
    const params = new URLSearchParams({
      format: "json",
      rows: String(limit),
      os: String(pagingParam("WORLD_BANK", page, limit).value),
      srt: "noticedate",
      order: "desc",
    });
    if (withIfbFilter) {
      params.set("notice_type", "Invitation for Bids");
    }
    if (!isAll) {
      params.set("qterm", q);
    }
    if (countryIso2 !== "ALL" || countries.length > 0) {
      params.set("project_ctry_code", countries.length > 0 ? countries.join("^") : countryIso2);
    }

    const res = await portalFetch(
      `https://search.worldbank.org/api/v2/procnotices?${params.toString()}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
      }
    );
    if (!res.ok) throw new Error(`World Bank API returned ${res.status}`);
    return (await res.json()) as { total?: number; procnotices?: WorldBankNotice[] };
  };

  let data = await queryWb(true);
  if (!data.procnotices || data.procnotices.length === 0) {
    data = await queryWb(false);
  }

  // The fallback query (no IFB filter) also returns contract awards; live search lists open tenders only.
  const openNotices = (data.procnotices ?? []).filter((n) => n.notice_type !== "Contract Award");
  const items: LivePortalNotice[] = openNotices.map((n) => {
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
    const deadline = worldBankDeadline(n);

    const ctry =
      countryIso2 !== "ALL"
        ? countryIso2
        : n.project_ctry_code?.trim() ||
          n.project_ctry_name?.trim() ||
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
      official_url: worldBankUrl(id),
    };
  });

  return {
    total: Number(data.total ?? items.length),
    items,
  };
}

interface SamOpportunity {
  noticeId?: string;
  solicitationNumber?: string | null;
  title?: string;
  fullParentPathName?: string | null;
  postedDate?: string | null;
  responseDeadLine?: string | null;
  naicsCode?: string | null;
  uiLink?: string | null;
  active?: string;
  type?: string | null;
  award?: {
    date?: string | null;
    amount?: string | number | null;
    awardee?: { name?: string | null } | null;
  } | null;
  placeOfPerformance?: SamPlace | null;
  typeOfSetAsideDescription?: string | null;
}

// shortcut: the pause lives in this server instance only; a shared store is needed if several instances run.
let samPausedUntil = 0;

export class SamQuotaError extends Error {
  constructor(public readonly availableAt: Date) {
    super(samQuotaReason(availableAt));
    this.name = "SamQuotaError";
  }
}

const SAM_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Next 00:00 UTC after `now`: SAM.gov quotas reset daily. Used when the 429 body has no readable time. */
function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/** Reads `nextAccessTime` (e.g. "2026-Dec-04 00:00:00+0000 UTC") from a SAM.gov 429 body, else the "access after" text. */
export function parseSamQuotaResetTime(body: string, now: Date = new Date()): Date {
  let text = body;
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    if (typeof parsed.nextAccessTime === "string") text = parsed.nextAccessTime;
    else text = Object.values(parsed).filter((v) => typeof v === "string").join(" ");
  } catch {
    // not JSON: scan the raw text
  }
  const named = /(\d{4})-([A-Za-z]{3})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text);
  const iso = /(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text);
  let at: number | null = null;
  if (named) {
    const month = SAM_MONTHS.indexOf(named[2].toLowerCase());
    if (month >= 0) at = Date.UTC(+named[1], month, +named[3], +named[4], +named[5], +named[6]);
  } else if (iso) {
    at = Date.UTC(+iso[1], +iso[2] - 1, +iso[3], +iso[4], +iso[5], +iso[6]);
  }
  // Times are UTC by contract; an unreadable or past time falls back to the next daily reset.
  return at !== null && at > now.getTime() ? new Date(at) : nextUtcMidnight(now);
}

export function samQuotaReason(availableAt: Date, now: Date = new Date()): string {
  const hhmm = availableAt.toISOString().slice(11, 16);
  const sameDay = availableAt.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
  const when = sameDay ? hhmm : `${availableAt.toISOString().slice(0, 10)} ${hhmm}`;
  return `SAM.gov daily limit reached; available again at ${when} UTC`;
}

/** The active pause end, or null when SAM.gov may be called. */
export function samPauseEnd(now: number = Date.now()): Date | null {
  return samPausedUntil > now ? new Date(samPausedUntil) : null;
}

export function pauseSamGov(until: Date): void {
  samPausedUntil = until.getTime();
}

export function clearSamPause(): void {
  samPausedUntil = 0;
}

function samDate(d: Date): string {
  const [year, month, day] = d.toISOString().slice(0, 10).split("-");
  return `${month}/${day}/${year}`;
}

/** SAM.gov Get Opportunities Public API v2: https://open.gsa.gov/api/get-opportunities-public-api/ */
async function requestSamGov(
  filter: Record<string, string>,
  limit: number,
  lookbackDays: number,
  page = 1
): Promise<{ total: number; rows: SamOpportunity[] }> {
  const apiKey = process.env.SAM_GOV_API_KEY?.trim();
  if (!apiKey) throw new Error(SAM_KEY_MISSING);
  const paused = samPauseEnd();
  if (paused) throw new SamQuotaError(paused);

  const size = Math.min(Math.max(limit, 1), 1000); // the API rejects limit > 1000
  const now = new Date();
  const params = new URLSearchParams({
    api_key: apiKey,
    postedFrom: samDate(new Date(now.getTime() - lookbackDays * 86_400_000)),
    postedTo: samDate(now),
    limit: String(size),
    offset: String(pagingParam("SAM_GOV", page, size).value),
    ...filter,
  });

  // The URL carries the key: never put it in an error or a log.
  const res = await portalFetch(
    `${process.env.SAM_GOV_API_BASE_URL?.trim() || "https://api.sam.gov/opportunities/v2/search"}?${params.toString()}`,
    { method: "GET", headers: { Accept: "application/json" } },
    false // never retry a 429: every call, even a refused one, counts against a very small daily quota
  );
  if (res.status === 429) {
    const resetAt = parseSamQuotaResetTime(await res.text().catch(() => ""));
    pauseSamGov(resetAt);
    throw new SamQuotaError(resetAt);
  }
  if (res.status === 404) return { total: 0, rows: [] }; // documented as "no data found"
  if (!res.ok) throw new Error(`SAM.gov API returned ${res.status}`);

  const data = (await res.json()) as {
    totalRecords?: number;
    opportunitiesData?: SamOpportunity[];
  };
  if (!Array.isArray(data.opportunitiesData)) {
    throw new Error("SAM.gov API returned an unexpected response");
  }
  const rows = data.opportunitiesData;
  return { total: Number(data.totalRecords ?? rows.length), rows };
}

function samUrl(r: SamOpportunity): string {
  const uiLink = r.uiLink?.trim() ?? "";
  return uiLink.startsWith("https://")
    ? uiLink
    : `https://sam.gov/opp/${encodeURIComponent(String(r.noticeId))}/view`;
}

async function querySamGov(
  filter: Record<string, string>,
  limit: number,
  page = 1
): Promise<PortalPage> {
  const { total, rows } = await requestSamGov(filter, limit, SAM_LOOKBACK_DAYS, page);
  const items: LivePortalNotice[] = rows
    .filter((r) => r.noticeId && r.active !== "No" && r.type !== "Award Notice")
    .map((r) => {
      const id = String(r.noticeId);
      const solnum = r.solicitationNumber?.trim() ?? "";
      const title = r.title?.trim() || `SAM.gov Opportunity ${id}`;
      const org = r.fullParentPathName?.trim() || "U.S. Federal Agency";
      return {
        id: `sam-${id}`,
        portal: "SAM_GOV",
        // Some solicitation numbers contain characters the import validator rejects.
        external_ref: LIVE_PORTAL_REF_PATTERNS.SAM_GOV.test(solnum) ? solnum : id,
        title,
        description: `${org} — ${title}`,
        buyer_name: org,
        country: countryToIso2(r.placeOfPerformance?.country?.code) ?? "US",
        cpv_codes: r.naicsCode ? [`NAICS ${r.naicsCode}`] : ["US-FED"],
        published_on: r.postedDate?.slice(0, 10) ?? null,
        deadline: r.responseDeadLine ?? null,
        official_url: samUrl(r),
        ...samItemFacts(r.placeOfPerformance, r.typeOfSetAsideDescription),
      };
    });

  return { total, items };
}

function fetchSamGovNotices(q: string, limit: number, page = 1): Promise<PortalPage> {
  const isAll = !q || q.toLowerCase() === "all";
  return querySamGov(isAll ? {} : { title: q }, limit, page);
}

/** Looks a notice up by noticeId or solicitation number, the two forms external_ref takes. */
async function lookupSamGovNotice(ref: string, limit: number): Promise<PortalPage> {
  if (/^[a-f0-9]{32}$/i.test(ref)) {
    const byId = await querySamGov({ noticeid: ref }, limit);
    if (byId.items.length > 0) return byId;
  }
  const bySolnum = await querySamGov({ solnum: ref }, limit);
  // One solicitation number can cover several notices; take the latest posting.
  bySolnum.items.sort((x, y) => (y.published_on ?? "").localeCompare(x.published_on ?? ""));
  return bySolnum;
}

/**
 * One numbered page of one portal, for the pager. Its own cache entry; a SAM.gov page counts against its quota.
 * Callers check isPageablePortal first.
 */
export function fetchLivePortalPage(portal: PageablePortal, q: string, country: string, page: number): Promise<PortalPage> {
  const query = sanitizePortalQuery(q) || "all";
  const load = (): Promise<PortalPage> => {
    switch (portal) {
      case "TED_EU":
        return fetchTedNotices(query, country, PAGE_SIZE, "", [], page);
      case "BOAMP_FR":
        return fetchBoampNotices(query, PAGE_SIZE, page);
      case "WORLD_BANK":
        return fetchWorldBankNotices(query, country, PAGE_SIZE, [], page);
      case "SAM_GOV":
        return fetchSamGovNotices(query, PAGE_SIZE, page);
    }
  };
  const ttl = portal === "SAM_GOV" ? SAM_CACHE_TTL_MS : CACHE_TTL_MS;
  return cachedSearch(pageCacheKey(portal, query, country, page), load, ttl).page.then((p) => ({
    ...p,
    items: p.items.filter((n) => !deadlinePassed(n.deadline)),
  }));
}

/** Past its closing moment. A notice with no readable deadline is never treated as expired. */
function deadlinePassed(deadline: string | null): boolean {
  const closing = parseDeadline(deadline).closingAtUtc;
  return closing !== null && Date.parse(closing) < Date.now();
}

/** Keeps the first `cap` notices of each portal, in the order given. */
function capPerPortal(items: LivePortalNotice[], cap: number): LivePortalNotice[] {
  const seen = new Map<string, number>();
  return items.filter((n) => {
    const count = seen.get(n.portal) ?? 0;
    seen.set(n.portal, count + 1);
    return count < cap;
  });
}

export async function searchAllLivePortals(options: {
  q: string;
  country?: string;
  /** Several countries at once (a region); `country` is then ignored. */
  countries?: string[];
  sector?: string;
  /** Part of the buyer name; applied to the results. */
  buyer?: string;
  limit?: number;
  /** Notices per portal, with no overall cap. Used by the first-page search. */
  perPortal?: number;
}): Promise<LivePortalSearchResult> {
  const q = sanitizePortalQuery(options.q) || "all";
  const countries = options.countries ?? [];
  const country = countries.length > 0 ? "ALL" : (options.country || "ALL").toUpperCase();
  const limit = Math.max(1, Math.min(options.limit ?? 10, 20));
  const sector = sectorById(options.sector ?? "");
  const buyer = foldText(options.buyer ?? "");

  const isGlobal = country === "ALL" && countries.length === 0;
  const wanted = countries.length > 0 ? countries : [country];
  const euWanted = wanted.filter((c) => ISO2_TO_ISO3[c]);

  const includeTed = isGlobal || euWanted.length > 0;
  const includeBoamp = isGlobal || wanted.includes("FR");
  // Only US searches reach SAM.gov: its quota is too small to spend on "All countries".
  const includeSam = wanted.includes("US");
  const includeWb = isGlobal || wanted.some((c) => c !== "US" && !ISO2_TO_ISO3[c]);
  const includeUkcf = isGlobal || wanted.includes("GB");
  // Prozorro has no keyword search, so it is only read when Ukraine is asked for.
  const includeProzorro = wanted.includes("UA");
  const includeSecop = isGlobal || wanted.includes("CO");
  const includeDncp = isGlobal || wanted.includes("PY");
  // The CanadaBuys feed is one ~6 MB file, so it is read only when Canada is asked for.
  const includeCanadaBuys = wanted.includes("CA");
  // IDB lends to Latin America and the Caribbean only, so its countries come from the registry.
  const includeIdb = isGlobal || wanted.some((c) => sourcesForCountry(c).some((s) => s.id === "IDB"));

  const activeCount = [includeTed, includeBoamp, includeSam, includeWb, includeUkcf, includeProzorro, includeSecop, includeDncp, includeCanadaBuys, includeIdb].filter(
    Boolean
  ).length;
  // Results filtered after the fetch need the widest page the portals are asked for.
  const perPortal = sector || buyer ? 20 : (options.perPortal ?? Math.max(2, Math.ceil(limit / Math.max(1, activeCount))));
  // shortcut: BOAMP, World Bank and SAM.gov take one keyword parameter, so a sector alone is searched by
  // its first word only; send every synonym once those fetchers can OR them.
  const keyword = (lang: "en" | "fr") => (q === "all" && sector ? sector.synonyms[lang][0] : q);
  // A page filtered here counts only what matched: the portal's own total is for the unfiltered query.
  const narrow = (page: PortalPage, bySector = true): PortalPage => {
    if (!buyer && !(bySector && sector)) return page;
    const items = page.items.filter(
      (n) =>
        (!buyer || foldText(n.buyer_name).includes(buyer)) &&
        (!bySector || !sector || noticeMatchesSector(n.cpv_codes, `${n.title} ${n.description}`, sector.id))
    );
    return { total: items.length, items };
  };

  const fetchedAt: number[] = [];
  const run = async (
    portal: LivePortalId,
    include: boolean,
    load: () => Promise<PortalPage>
  ): Promise<PortalPage> => {
    if (!include) return { total: 0, items: [] };
    const key = JSON.stringify([portal, q.toLowerCase(), country, countries, sector?.id ?? "", perPortal]);
    const entry = cachedSearch(key, load, portal === "SAM_GOV" ? SAM_CACHE_TTL_MS : CACHE_TTL_MS);
    const page = await entry.page;
    fetchedAt.push(entry.at);
    return page;
  };
  const samUnconfigured = includeSam && !process.env.SAM_GOV_API_KEY?.trim();

  const [tedRes, boampRes, wbRes, samRes, ukcfRes, prozorroRes, secopRes, dncpRes, canadaRes, idbRes] = await Promise.allSettled([
    run("TED_EU", includeTed, () =>
      fetchTedNotices(q, country, perPortal, sector?.id, countries.length > 0 ? euWanted : [])
    ).then((page) => narrow(page, false)), // TED has already filtered by CPV
    run("BOAMP_FR", includeBoamp, () => fetchBoampNotices(keyword("fr"), perPortal)).then((page) => narrow(page)),
    run("WORLD_BANK", includeWb, () => fetchWorldBankNotices(keyword("en"), country, perPortal, countries))
      .then((page) =>
        // A country list leaves the portal's country names on the notices; read them back as codes.
        countries.length > 0
          ? { ...page, items: page.items.map((n) => ({ ...n, country: countryFromName(n.country) ?? n.country })) }
          : page
      )
      .then((page) => narrow(page)),
    samUnconfigured
      ? Promise.reject(new Error(SAM_KEY_MISSING))
      : run("SAM_GOV", includeSam, () => fetchSamGovNotices(keyword("en"), perPortal)).then((page) => narrow(page)),
    run("UK_CONTRACTS_FINDER", includeUkcf, () => searchUkContractsFinder(keyword("en"), perPortal)).then((page) => narrow(page)),
    run("PROZORRO_UA", includeProzorro, () => searchProzorro(q, Math.min(perPortal, 8))).then((page) => narrow(page)),
    run("SECOP_CO", includeSecop, () => searchSecop(q, perPortal)).then((page) => narrow(page)),
    run("DNCP_PY", includeDncp, () => searchDncp(q, perPortal)).then((page) => narrow(page)),
    run("CANADABUYS_CA", includeCanadaBuys, () => searchCanadaBuys(q, perPortal)).then((page) => narrow(page)),
    run("IDB", includeIdb, () => searchIdb(q, perPortal)).then((page) => {
      // Only the countries asked for: the IDB feed covers every borrowing country.
      const items = isGlobal ? page.items : page.items.filter((n) => wanted.includes(n.country));
      return narrow({ total: items.length, items });
    }),
  ]);
  const samQuota =
    samRes.status === "rejected" && samRes.reason instanceof SamQuotaError ? samRes.reason.availableAt : null;
  const pageOf = (res: PromiseSettledResult<PortalPage>): PortalPage =>
    res.status === "fulfilled" ? res.value : { total: 0, items: [] };
  const statusOf = (include: boolean, res: PromiseSettledResult<PortalPage>) =>
    !include ? "skipped" : res.status === "fulfilled" ? "ok" : "error";
  const [ukcfData, prozorroData, secopData, dncpData, canadaData, idbData] = [
    pageOf(ukcfRes),
    pageOf(prozorroRes),
    pageOf(secopRes),
    pageOf(dncpRes),
    pageOf(canadaRes),
    pageOf(idbRes),
  ];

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
    ...ukcfData.items,
    ...prozorroData.items,
    ...secopData.items,
    ...dncpData.items,
    ...canadaData.items,
    ...idbData.items,
  ]
    .filter((n) => !deadlinePassed(n.deadline))
    .sort((a, b) => (b.published_on ?? "").localeCompare(a.published_on ?? ""));
  const shown = options.perPortal ? capPerPortal(items, options.perPortal) : items.slice(0, limit);

  return {
    query: q,
    country,
    total_ted: tedData.total,
    total_boamp: boampData.total,
    total_worldbank: wbData.total,
    total_sam: samData.total,
    total_ukcf: ukcfData.total,
    total_prozorro: prozorroData.total,
    total_secop: secopData.total,
    total_dncp: dncpData.total,
    total_canadabuys: canadaData.total,
    total_idb: idbData.total,
    // The oldest upstream call behind these results, so cached data is not stamped as fresh.
    checked_at_utc: new Date(
      fetchedAt.length ? Math.min(...fetchedAt) : Date.now()
    ).toISOString(),
    items: shown,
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
      ukcf: statusOf(includeUkcf, ukcfRes),
      prozorro: statusOf(includeProzorro, prozorroRes),
      secop: statusOf(includeSecop, secopRes),
      dncp: statusOf(includeDncp, dncpRes),
      canadabuys: statusOf(includeCanadaBuys, canadaRes),
      idb: statusOf(includeIdb, idbRes),
    },
    ...(samUnconfigured
      ? { source_reasons: { sam: SAM_KEY_MISSING } }
      : samQuota
        ? { source_reasons: { sam: samQuotaReason(samQuota) }, sam_available_at: samQuota.toISOString() }
        : {}),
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
        result = await lookupSamGovNotice(externalRef, 10);
        break;
      case "UK_CONTRACTS_FINDER":
        result = await fetchUkContractsFinderNotice(externalRef);
        break;
      case "PROZORRO_UA":
        result = await fetchProzorroNotice(externalRef);
        break;
      case "SECOP_CO":
        result = await fetchSecopNotice(externalRef);
        break;
      case "DNCP_PY":
        result = await fetchDncpNotice(externalRef);
        break;
      case "CANADABUYS_CA":
        result = await fetchCanadaBuysNotice(externalRef);
        break;
      case "IDB":
        result = await fetchIdbNotice(externalRef);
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

  // Eligibility text the official source publishes, kept word for word for a person to check.
  const eligibility: TrustedImportClause[] = (notice.eligibility ?? []).map((text, i) => ({
    clause_ref: `Eligibility ${i + 1}`,
    page_number: 1,
    category: "ELIGIBILITY",
    requirement_text: text,
    verbatim_quote: text.slice(0, 600),
    verification_status: "NEEDS_REVIEW",
  }));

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
    clauses: [...(aiSignals?.clauses ?? []), ...eligibility],
    items: notice.items ?? [],
    delivery_place: notice.delivery_places?.length ? notice.delivery_places : null,
  };
}

export type NoticeKind = "INITIAL" | "CORRIGENDUM" | "CANCELLED" | "AWARDED" | "ARCHIVED";

export interface ObservedAward {
  winner_name: string | null;
  amount: string | null;
  currency: string | null;
  award_date: string | null;
  notice_ref: string;
}

/** Facts read from the newest official notice of a procedure; body of core-api `/observed`. */
export interface ObservedNotice {
  /** null = the newest notice states no readable deadline, which never means "removed". */
  closing_at_utc: string | null;
  closing_time_published: boolean;
  timezone_published: boolean;
  notice_kind: NoticeKind;
  source_notice_ref: string;
  official_url: string;
  raw_sha256: string;
  award?: ObservedAward;
  items?: NoticeItem[];
  delivery_place?: DeliveryPlace[];
}

const LOOKUP_LIMIT = 50;
const SAM_LOOKUP_DAYS = 364; // postedFrom/postedTo are mandatory and at most one year apart

export async function observe(
  raw: unknown,
  kind: NoticeKind,
  ref: string,
  url: string,
  deadline: string | null,
  award?: ObservedAward,
  facts: { items?: NoticeItem[]; delivery_places?: DeliveryPlace[] } = {}
): Promise<ObservedNotice> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(raw)));
  const dl = parseDeadline(deadline);
  return {
    closing_at_utc: dl.closingAtUtc,
    closing_time_published: dl.closingTimePublished,
    timezone_published: dl.timezonePublished,
    notice_kind: kind,
    source_notice_ref: ref,
    official_url: url,
    raw_sha256: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(""),
    ...(award ? { award } : {}),
    ...(facts.items?.length ? { items: facts.items } : {}),
    ...(facts.delivery_places?.length ? { delivery_place: facts.delivery_places } : {}),
  };
}

const asList = (value: unknown): string[] =>
  value == null ? [] : (Array.isArray(value) ? value : [value]).map(String);

const joinNames = (names: string[]): string | null =>
  [...new Set(names.map((n) => n.trim()).filter(Boolean))].join("; ") || null;

export const decimalString = (value: unknown): string | null => {
  const text = typeof value === "number" || typeof value === "string" ? String(value).trim() : "";
  return /^\d{1,14}(\.\d+)?$/.test(text) ? text : null;
};

export const isoDate = (value: unknown): string | null =>
  typeof value === "string" ? (value.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null) : null;

async function searchTedLookup(query: string, limit: number): Promise<Array<Record<string, unknown>>> {
  const res = await portalFetch("https://api.ted.europa.eu/v3/notices/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      query,
      scope: "ALL",
      fields: [
        "publication-number",
        "procedure-identifier",
        "notice-type",
        "publication-date",
        "deadline-receipt-tender-date-lot",
        "change-reason-code",
        "winner-name",
        "winner-selection-status",
        "winner-decision-date",
        "total-value",
        "total-value-cur",
        "tender-value",
        "tender-value-cur",
        "links",
        ...TED_ITEM_FIELDS,
      ],
      page: 1,
      limit,
    }),
  });
  if (!res.ok) throw new Error(`TED API returned ${res.status}`);
  const data = (await res.json()) as { notices?: Array<Record<string, unknown>> };
  return data.notices ?? [];
}

function tedAward(n: Record<string, unknown>, pubNum: string): ObservedAward {
  const names = n["winner-name"] as Record<string, unknown> | undefined;
  const tenderValues = asList(n["tender-value"]);
  const [value, currencies] =
    n["total-value"] != null
      ? [n["total-value"], n["total-value-cur"]]
      : [tenderValues.length === 1 ? tenderValues[0] : null, n["tender-value-cur"]];
  const amount = decimalString(value);
  return {
    winner_name: joinNames(asList(Object.values(names ?? {})[0])),
    amount,
    currency: amount ? (asList(currencies)[0] ?? null) : null,
    award_date: isoDate(asList(n["winner-decision-date"])[0]),
    notice_ref: pubNum,
  };
}

async function lookupTedUpdates(ref: string): Promise<ObservedNotice | null> {
  if (!LIVE_PORTAL_REF_PATTERNS.TED_EU.test(ref)) return null;
  const [own] = await searchTedLookup(`publication-number = ${ref}`, 1);
  if (!own) return null;
  const procedure = String(own["procedure-identifier"] ?? "");
  const chain = /^[A-Za-z0-9-]+$/.test(procedure)
    ? await searchTedLookup(`procedure-identifier = ${procedure} SORT BY PD DESC`, LOOKUP_LIMIT)
    : [own]; // notices without a procedure identifier cannot be followed
  const order = (n: Record<string, unknown>) => {
    const [seq, year] = String(n["publication-number"]).split("-");
    return `${isoDate(n["publication-date"])} ${year} ${seq.padStart(10, "0")}`;
  };
  const newest = [...chain].sort((a, b) => order(b).localeCompare(order(a)))[0] ?? own;

  const pubNum = String(newest["publication-number"]);
  const reasons = asList(newest["change-reason-code"]);
  const winners = asList(newest["winner-selection-status"]);
  let kind: NoticeKind = "INITIAL";
  if (reasons.includes("cancel")) {
    kind = "CANCELLED";
  } else if (String(newest["notice-type"]).startsWith("can-")) {
    // shortcut: a result notice for one lot marks the whole tender; track lots once tenders have them.
    if (newest["winner-name"] || winners.includes("selec-w")) kind = "AWARDED";
    else if (winners.length > 0 && winners.every((w) => w === "clos-nw")) kind = "ARCHIVED";
  } else if (reasons.length > 0 && pubNum !== ref) {
    kind = "CORRIGENDUM";
  }
  // The digest identifies a notice already applied, so it stays over the fields it was first built from.
  const digested = Object.fromEntries(
    Object.entries(newest).filter(([field]) => !TED_ITEM_FIELDS.includes(field))
  );
  return observe(
    digested,
    kind,
    pubNum,
    tedUrl(newest, pubNum),
    asList(newest["deadline-receipt-tender-date-lot"])[0] ?? null, // the same lot the import reads
    kind === "AWARDED" ? tedAward(newest, pubNum) : undefined,
    tedItemFacts(newest)
  );
}

interface BoampRecord {
  idweb?: string;
  nature?: string;
  dateparution?: string;
  datelimitereponse?: string | null;
  titulaire?: string[] | null;
  donnees?: string | null;
  url_avis?: string | null;
}

const BOAMP_UPDATE_NATURES = ["RECTIFICATIF", "MODIFICATION", "ANNULATION", "ATTRIBUTION"];

/** The new reception date, only where the MAPA schema states it as a field. */
function boampNewDeadline(donnees: string | null | undefined): string | null {
  // unverified: other schemas (FNSimple, eForms) give a changed deadline as free text only; not read.
  try {
    const infos = JSON.parse(donnees ?? "")?.MAPA?.rectificatif?.infosRectif;
    const change = [infos].flat().find((i) => i?.rubDelais === "ReceptionOffres");
    return typeof change?.lireDate === "string" ? change.lireDate : null;
  } catch {
    return null;
  }
}

async function lookupBoampUpdates(ref: string): Promise<ObservedNotice | null> {
  if (!LIVE_PORTAL_REF_PATTERNS.BOAMP_FR.test(ref)) return null;
  const idweb = ref.slice("BOAMP-".length);
  const params = new URLSearchParams({
    where: `idweb="${idweb}" or annonce_lie="${idweb}"`,
    select: "idweb,nature,dateparution,datelimitereponse,titulaire,annonce_lie,url_avis,donnees",
    order_by: "dateparution DESC",
    limit: String(LOOKUP_LIMIT),
  });
  const res = await portalFetch(
    `https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records?${params.toString()}`,
    { method: "GET", headers: { Accept: "application/json" } }
  );
  if (!res.ok) throw new Error(`BOAMP API returned ${res.status}`);
  const data = (await res.json()) as { results?: BoampRecord[] };

  const order = (r: BoampRecord) => `${r.dateparution} ${r.idweb}`;
  const newest = (data.results ?? [])
    .filter((r) => r.idweb === idweb || BOAMP_UPDATE_NATURES.includes(r.nature ?? ""))
    .sort((a, b) => order(b).localeCompare(order(a), "en", { numeric: true }))[0];
  if (!newest?.idweb) return null;

  const isOwn = newest.idweb === idweb;
  const holders = newest.titulaire ?? [];
  let kind: NoticeKind = "INITIAL";
  if (newest.nature === "ANNULATION") {
    kind = "CANCELLED";
  } else if (newest.nature === "ATTRIBUTION" || (newest.nature === "MODIFICATION" && holders.length > 0)) {
    kind = "AWARDED"; // a modification naming a holder is only published once the contract is awarded
  } else if (!isOwn) {
    kind = "CORRIGENDUM";
  }

  return observe(
    newest,
    kind,
    newest.idweb,
    newest.url_avis?.trim() || `https://www.boamp.fr/pages/avis/?q=idweb:${encodeURIComponent(newest.idweb)}`,
    isOwn ? (newest.datelimitereponse ?? null) : boampNewDeadline(newest.donnees),
    // unverified: award amount and decision date are not dataset fields; not read.
    kind === "AWARDED"
      ? { winner_name: joinNames(holders), amount: null, currency: null, award_date: null, notice_ref: newest.idweb }
      : undefined,
    boampItemFacts(newest.donnees)
  );
}

async function searchWorldBankLookup(filter: Record<string, string>): Promise<WorldBankNotice[]> {
  const params = new URLSearchParams({
    format: "json",
    rows: String(LOOKUP_LIMIT),
    srt: "noticedate",
    order: "desc",
    ...filter,
  });
  const res = await portalFetch(`https://search.worldbank.org/api/v2/procnotices?${params.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`World Bank API returned ${res.status}`);
  return ((await res.json()) as { procnotices?: WorldBankNotice[] }).procnotices ?? [];
}

/** Notices of one procurement share project_id + bid_reference_no. */
async function lookupWorldBankUpdates(ref: string): Promise<ObservedNotice | null> {
  let bidRef = ref;
  let project: string | undefined;
  let matches: WorldBankNotice[] = [];
  if (/^OP\d+$/.test(ref)) {
    const own = (await searchWorldBankLookup({ id: ref })).find((n) => n.id === ref);
    if (!own) return null;
    matches = [own];
    bidRef = own.bid_reference_no?.trim() ?? "";
    project = own.project_id;
  }
  if (bidRef) {
    const found = (await searchWorldBankLookup({ qterm: bidRef })).filter(
      (n) => n.bid_reference_no?.trim() === bidRef && (!project || n.project_id === project)
    );
    if (found.length > 0) matches = found;
  }
  // The same reference under two projects cannot be told apart from external_ref alone.
  if (new Set(matches.map((n) => n.project_id)).size !== 1) return null;

  const order = (n: WorldBankNotice) => Date.parse(n.noticedate ?? "") || 0;
  const newest = matches.sort((a, b) => order(b) - order(a) || String(b.id).localeCompare(String(a.id)))[0];
  const id = String(newest.id);
  const awarded = newest.notice_type === "Contract Award";
  return observe(
    newest,
    awarded ? "AWARDED" : "INITIAL",
    id,
    worldBankUrl(id),
    worldBankDeadline(newest),
    // unverified: winner and value exist only inside the notice HTML, which is not parsed.
    awarded ? { winner_name: null, amount: null, currency: null, award_date: null, notice_ref: id } : undefined
  );
}

async function lookupSamGovUpdates(ref: string): Promise<ObservedNotice | null> {
  const query = async (filter: Record<string, string>) =>
    (await requestSamGov(filter, LOOKUP_LIMIT, SAM_LOOKUP_DAYS)).rows.filter((r) => r.noticeId);
  // external_ref is either a noticeId or a solicitation number.
  const byId = /^[a-f0-9]{32}$/i.test(ref) ? await query({ noticeid: ref }) : [];
  const solnum = byId.length > 0 ? byId[0].solicitationNumber?.trim() : ref;
  const chain = solnum ? await query({ solnum }) : [];
  const rows = (chain.length > 0 ? chain : byId).sort((a, b) =>
    (b.postedDate ?? "").localeCompare(a.postedDate ?? "")
  );
  if (rows.length === 0) return null;

  // The unfiltered solicitation lookup already returns award notices, so no ptype=a call is needed.
  const awardNotice = rows.find((r) => r.type === "Award Notice");
  const newest = awardNotice ?? rows[0];
  const id = String(newest.noticeId);
  // unverified: no live key, so these fields follow the documentation only. The documentation
  // describes no cancellation marker and no award currency, so neither is read.
  const kind: NoticeKind = awardNotice ? "AWARDED" : newest.active === "No" ? "ARCHIVED" : "INITIAL";
  const award = awardNotice?.award;
  return observe(
    newest,
    kind,
    id,
    samUrl(newest),
    newest.responseDeadLine ?? null,
    award
      ? {
          winner_name: award.awardee?.name?.trim() || null,
          amount: decimalString(award.amount),
          currency: null,
          award_date: isoDate(award.date),
          notice_ref: id,
        }
      : undefined,
    samItemFacts(newest.placeOfPerformance, null)
  );
}

/**
 * Newest official state of an imported procedure, or null when the portal returns nothing usable.
 * Throws when the portal is unreachable. TED, BOAMP and World Bank lookups have no date cutoff.
 */
export async function lookupProcedureUpdates(
  portal: LivePortalId,
  externalRef: string
): Promise<ObservedNotice | null> {
  switch (portal) {
    case "TED_EU":
      return lookupTedUpdates(externalRef);
    case "BOAMP_FR":
      return lookupBoampUpdates(externalRef);
    case "WORLD_BANK":
      return lookupWorldBankUpdates(externalRef);
    case "SAM_GOV":
      return lookupSamGovUpdates(externalRef);
    case "UK_CONTRACTS_FINDER":
      return lookupUkContractsFinderUpdates(externalRef);
    case "PROZORRO_UA":
      return lookupProzorroUpdates(externalRef);
    case "SECOP_CO":
      return lookupSecopUpdates(externalRef);
    case "DNCP_PY":
      return lookupDncpUpdates(externalRef);
    // The file lists only open notices, so a missing one says nothing about its status: nothing observed.
    case "CANADABUYS_CA":
      return null;
    // An award row cannot be linked to its tender by title, so no lifecycle is observed for IDB.
    case "IDB":
      return null;
    default:
      return null;
  }
}
