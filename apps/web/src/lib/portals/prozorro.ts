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

/**
 * Ukraine Prozorro public API (no key). It lists tenders by date only, with no keyword search,
 * so search reads the latest open tenders and filters their titles locally.
 */
const API = "https://public-api.prozorro.gov.ua/api/2.5/tenders";
const LATEST_SCAN = 40;

export interface ProzorroTender {
  id?: string;
  tenderID?: string;
  title?: string;
  description?: string;
  status?: string;
  dateCreated?: string;
  procuringEntity?: { name?: string };
  tenderPeriod?: { endDate?: string };
  items?: Array<{ classification?: { scheme?: string; id?: string } }>;
  awards?: Array<{
    status?: string;
    date?: string;
    value?: { amount?: number; currency?: string };
    suppliers?: Array<{ name?: string }>;
  }>;
}

const tenderUrl = (t: ProzorroTender) => `https://prozorro.gov.ua/tender/${t.tenderID ?? t.id}`;

export function prozorroToNotice(t: ProzorroTender): LivePortalNotice | null {
  if (!t.id || !t.title) return null;
  const cpvs = (t.items ?? [])
    .filter((i) => i.classification?.scheme === "ДК021")
    .map((i) => (i.classification?.id ?? "").slice(0, 8))
    .filter((c) => /^\d{8}$/.test(c));
  return {
    id: `prozorro-${t.id}`,
    portal: "PROZORRO_UA",
    external_ref: t.id,
    title: t.title.trim(),
    description: (t.description || t.title).trim(),
    buyer_name: t.procuringEntity?.name?.trim() || "Procuring entity (Ukraine)",
    country: "UA",
    // ДК021 is Ukraine's CPV 2008 adoption, so its 8-digit codes are CPV codes.
    cpv_codes: [...new Set(cpvs)],
    published_on: isoDate(t.dateCreated),
    deadline: t.tenderPeriod?.endDate ?? null,
    official_url: tenderUrl(t),
  };
}

async function getTender(id: string): Promise<ProzorroTender | null> {
  const res = await portalFetch(`${API}/${encodeURIComponent(id)}`, { headers: { Accept: "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Prozorro HTTP ${res.status}`);
  return ((await res.json()) as { data: ProzorroTender }).data;
}

export async function searchProzorro(q: string, limit: number): Promise<PortalPage> {
  const res = await portalFetch(`${API}?descending=1&limit=${LATEST_SCAN}&opt_fields=status`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Prozorro HTTP ${res.status}`);
  const open = ((await res.json()) as { data: Array<{ id: string; status: string }> }).data
    .filter((t) => t.status === "active.tendering")
    .slice(0, limit);
  const tenders = await Promise.all(open.map((t) => getTender(t.id).catch(() => null)));
  const needle = q === "all" ? "" : q.toLowerCase();
  const items = tenders
    .map((t) => (t ? prozorroToNotice(t) : null))
    .filter((n): n is LivePortalNotice => n !== null)
    .filter((n) => !needle || `${n.title} ${n.description}`.toLowerCase().includes(needle));
  return { total: items.length, items };
}

export async function fetchProzorroNotice(id: string): Promise<PortalPage> {
  const tender = await getTender(id);
  const notice = tender ? prozorroToNotice(tender) : null;
  return { total: notice ? 1 : 0, items: notice ? [notice] : [] };
}

/** Prozorro statuses: active.*, complete (awarded), cancelled, unsuccessful. */
export function prozorroObservedKind(t: ProzorroTender): NoticeKind {
  if (t.status === "cancelled" || t.status === "unsuccessful") return "CANCELLED";
  if (t.status === "complete") return "AWARDED";
  return "INITIAL";
}

export async function lookupProzorroUpdates(id: string): Promise<ObservedNotice | null> {
  const tender = await getTender(id);
  if (!tender) return null;
  const kind = prozorroObservedKind(tender);
  const award = tender.awards?.find((a) => a.status === "active");
  return observe(
    tender,
    kind,
    tender.tenderID ?? id,
    tenderUrl(tender),
    tender.tenderPeriod?.endDate ?? null,
    kind === "AWARDED" && award
      ? {
          winner_name: award.suppliers?.map((s) => s.name?.trim()).filter(Boolean).join("; ") || null,
          amount: decimalString(award.value?.amount),
          currency: award.value?.currency ?? null,
          award_date: isoDate(award.date),
          notice_ref: tender.tenderID ?? id,
        }
      : undefined
  );
}
