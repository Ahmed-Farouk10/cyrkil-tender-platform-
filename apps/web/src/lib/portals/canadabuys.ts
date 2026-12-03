import { isoDate, type LivePortalNotice, type PortalPage } from "../livePortals";

/** Canada's official CanadaBuys open tender notices: one keyless CSV listing the open notices, in English and French. */
const CSV_URL = "https://canadabuys.canada.ca/opendata/pub/openTenderNotice-ouvertAvisAppelOffres.csv";
const PORTAL_URL = "https://canadabuys.canada.ca/en/tender-opportunities";
const CACHE_TTL_MS = 3_600_000;

// Column headers as published in the CSV (English-French pairs).
const COL = {
  ref: "referenceNumber-numeroReference",
  titleEn: "title-titre-eng",
  titleFr: "title-titre-fra",
  descEn: "tenderDescription-descriptionAppelOffres-eng",
  descFr: "tenderDescription-descriptionAppelOffres-fra",
  buyer: "contractingEntityName-nomEntitContractante-eng",
  published: "publicationDate-datePublication",
  closing: "tenderClosingDate-appelOffresDateCloture",
  url: "noticeURL-URLavis-eng",
} as const;

type Row = Record<string, string>;

/** RFC 4180: quoted fields, "" escapes, commas and line breaks inside quotes, CRLF or LF, BOM dropped. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (src[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

// shortcut: per server instance cache, move to shared cache if traffic grows
let cache: { at: number; rows: Promise<Row[]> } | null = null;
/** The whole file is ~6 MB, which outlasts the usual upstream timeout. */
const DOWNLOAD_TIMEOUT_MS = 30_000;

async function download(): Promise<Row[]> {
  // The host's WAF refuses Node's default User-Agent (403), so a named client is sent.
  const res = await fetch(CSV_URL, {
    headers: { Accept: "text/csv", "User-Agent": "CyrkilTenderPlatform/1.0" },
    cache: "no-store",
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`CanadaBuys HTTP ${res.status}`);
  const [header = [], ...body] = parseCsv(await res.text());
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

/** Concurrent callers share one download; a failed download is not cached. */
function openNotices(): Promise<Row[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.rows;
  const rows = download();
  cache = { at: Date.now(), rows };
  rows.catch(() => {
    if (cache?.rows === rows) cache = null;
  });
  return rows;
}

export function canadaBuysToNotice(r: Row): LivePortalNotice | null {
  const ref = r[COL.ref]?.trim();
  const title = (r[COL.titleEn] || r[COL.titleFr] || "").trim();
  if (!ref || !title) return null;
  return {
    id: `canadabuys-${ref}`,
    portal: "CANADABUYS_CA",
    external_ref: ref,
    title,
    description: (r[COL.descEn] || r[COL.descFr] || title).trim(),
    buyer_name: r[COL.buyer]?.trim() || "Contracting entity (Canada)",
    country: "CA",
    // CanadaBuys classifies items with UNSPSC, not CPV.
    cpv_codes: [],
    published_on: isoDate(r[COL.published]),
    // The tender closing date only, kept as published: the file states no timezone, so none is added.
    deadline: r[COL.closing]?.trim() || null,
    official_url: r[COL.url]?.trim() || PORTAL_URL,
  };
}

export async function searchCanadaBuys(q: string, limit: number): Promise<PortalPage> {
  const needle = q === "all" ? "" : q.toLowerCase();
  const matched = (await openNotices())
    .filter((r) =>
      !needle || [r[COL.titleEn], r[COL.titleFr], r[COL.descEn]].some((t) => t?.toLowerCase().includes(needle))
    )
    .map(canadaBuysToNotice)
    .filter((n): n is LivePortalNotice => n !== null)
    .sort((a, b) => (b.published_on ?? "").localeCompare(a.published_on ?? ""));
  return { total: matched.length, items: matched.slice(0, limit) };
}

export async function fetchCanadaBuysNotice(ref: string): Promise<PortalPage> {
  const row = (await openNotices()).find((r) => r[COL.ref]?.trim() === ref);
  const notice = row ? canadaBuysToNotice(row) : null;
  return { total: notice ? 1 : 0, items: notice ? [notice] : [] };
}
