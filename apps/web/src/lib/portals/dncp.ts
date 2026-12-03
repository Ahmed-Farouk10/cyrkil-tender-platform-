import {
  decimalString,
  isoDate,
  observe,
  portalFetch,
  type LivePortalNotice,
  type NoticeKind,
  type ObservedNotice,
  type PortalPage,
} from "../livePortals";

/** Paraguay DNCP open contracting data: the official OCDS v3 API (no key). */
const API = "https://www.contrataciones.gov.py/datos/api/v3/doc";
const PORTAL_URL = "https://www.contrataciones.gov.py/";
const OPEN_STATUS = "En Convocatoria (Abierta)";
/** The API has no keyword search, so the latest open tenders are read and their titles filtered here. */
const LATEST_SCAN = 50;

export interface DncpRelease {
  ocid?: string;
  date?: string;
  buyer?: { name?: string };
  tender?: {
    title?: string;
    description?: string;
    statusDetails?: string;
    datePublished?: string;
    tenderPeriod?: { endDate?: string };
    procuringEntity?: { name?: string };
    documents?: Array<{ documentType?: string; url?: string }>;
  };
  awards?: Array<{
    statusDetails?: string;
    date?: string;
    value?: { amount?: number; currency?: string };
    suppliers?: Array<{ name?: string }>;
  }>;
}

interface DncpPackage {
  records?: Array<{ ocid: string; compiledRelease?: DncpRelease }>;
}

const noticeUrl = (r: DncpRelease) =>
  r.tender?.documents?.find((d) => d.documentType === "tenderNotice")?.url ?? PORTAL_URL;

export function dncpToNotice(r: DncpRelease): LivePortalNotice | null {
  const ref = r.ocid?.trim();
  const title = r.tender?.title;
  if (!ref || !title) return null;
  return {
    id: `dncp-${ref}`,
    portal: "DNCP_PY",
    external_ref: ref,
    title: title.trim(),
    description: (r.tender?.description ?? title).trim(),
    buyer_name: (r.buyer?.name ?? r.tender?.procuringEntity?.name)?.trim() || "Entidad contratante (Paraguay)",
    country: "PY",
    // DNCP classifies items with its own catalogue, not CPV.
    cpv_codes: [],
    // The search payload omits datePublished; the release date then stands in for it.
    published_on: isoDate(r.tender?.datePublished ?? r.date),
    // The tender's own bid closing date only; no other date is used as the deadline.
    deadline: r.tender?.tenderPeriod?.endDate ?? null,
    official_url: noticeUrl(r),
  };
}

async function query(path: string): Promise<Response> {
  return portalFetch(`${API}/${path}`, { headers: { Accept: "application/json" } });
}

async function getRelease(ocid: string): Promise<DncpRelease | null> {
  const res = await query(`ocds/record/${encodeURIComponent(ocid)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`DNCP HTTP ${res.status}`);
  return ((await res.json()) as DncpPackage).records?.[0]?.compiledRelease ?? null;
}

export async function searchDncp(q: string, limit: number): Promise<PortalPage> {
  const res = await query(
    `search/processes?${new URLSearchParams({ "tender.statusDetails": OPEN_STATUS, items_per_page: String(LATEST_SCAN), page: "1" })}`
  );
  if (!res.ok) throw new Error(`DNCP HTTP ${res.status}`);
  const needle = q === "all" ? "" : q.toLowerCase();
  const items = ((await res.json()) as DncpPackage).records
    ?.map((r) => (r.compiledRelease ? dncpToNotice(r.compiledRelease) : null))
    .filter((n): n is LivePortalNotice => n !== null)
    .filter((n) => !needle || `${n.title} ${n.description}`.toLowerCase().includes(needle))
    .slice(0, limit) ?? [];
  return { total: items.length, items };
}

export async function fetchDncpNotice(ref: string): Promise<PortalPage> {
  const release = await getRelease(ref);
  const notice = release ? dncpToNotice(release) : null;
  return { total: notice ? 1 : 0, items: notice ? [notice] : [] };
}

/** DNCP tender statuses as published: "En Convocatoria (Abierta)", "Adjudicada", "Anulada o Cancelada", "Cancelado", "Desierta". */
export function dncpObservedKind(r: DncpRelease): NoticeKind | null {
  const status = r.tender?.statusDetails ?? "";
  if (/anulad|cancelad/i.test(status)) return "CANCELLED";
  // "Desierta": no valid bids, so the procedure closed without an award; it was not cancelled.
  if (/desiert/i.test(status)) return "ARCHIVED";
  if (/^adjudicad/i.test(status)) return "AWARDED";
  if (/convocatoria/i.test(status)) return "INITIAL";
  // shortcut: an unlisted status is not guessed at, so no lifecycle is reported for it; add it once published.
  return null;
}

export async function lookupDncpUpdates(ref: string): Promise<ObservedNotice | null> {
  const release = await getRelease(ref);
  const kind = release ? dncpObservedKind(release) : null;
  if (!release || !kind) return null;
  const award = release.awards?.find((a) => a.statusDetails === "publicado");
  return observe(
    release,
    kind,
    ref,
    noticeUrl(release),
    release.tender?.tenderPeriod?.endDate ?? null,
    kind === "AWARDED" && award
      ? {
          winner_name: award.suppliers?.map((s) => s.name?.trim()).filter(Boolean).join("; ") || null,
          amount: decimalString(award.value?.amount),
          currency: award.value?.currency ?? null,
          award_date: isoDate(award.date),
          notice_ref: ref,
        }
      : undefined
  );
}
