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

/** UK Contracts Finder official API (Crown copyright, Open Government Licence; no key). */
const BASE = "https://www.contractsfinder.service.gov.uk";

interface CfItem {
  id?: string;
  title?: string;
  description?: string;
  organisationName?: string;
  cpvCodes?: string | string[];
  publishedDate?: string;
  deadlineDate?: string | null;
  status?: string;
  noticeStatus?: string;
}

const noticeUrl = (id: string) => `${BASE}/Notice/${id}`;

export function cfToNotice(item: CfItem): LivePortalNotice | null {
  if (!item.id || !item.title) return null;
  const cpvs = Array.isArray(item.cpvCodes) ? item.cpvCodes : (item.cpvCodes ?? "").split(/\s+/);
  return {
    id: `ukcf-${item.id}`,
    portal: "UK_CONTRACTS_FINDER",
    external_ref: item.id,
    title: item.title.trim(),
    description: (item.description ?? item.title).trim(),
    buyer_name: item.organisationName?.trim() || "UK contracting authority",
    country: "GB",
    cpv_codes: cpvs.filter((c) => /^\d{8}$/.test(c)),
    published_on: isoDate(item.publishedDate),
    deadline: item.deadlineDate || null,
    official_url: noticeUrl(item.id),
  };
}

export async function searchUkContractsFinder(q: string, limit: number): Promise<PortalPage> {
  const res = await portalFetch(`${BASE}/api/rest/2/search_notices/json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ searchCriteria: { ...(q !== "all" && { keyword: q }), statuses: ["Open"] }, size: limit }),
  });
  if (!res.ok) throw new Error(`Contracts Finder HTTP ${res.status}`);
  const data = (await res.json()) as { hitCount?: number; noticeList?: Array<{ item: CfItem }> };
  const items = (data.noticeList ?? []).map((n) => cfToNotice(n.item)).filter((n): n is LivePortalNotice => n !== null);
  return { total: data.hitCount ?? items.length, items };
}

interface CfPublished {
  notice?: CfItem & { status?: string };
  awards?: Array<{ supplierName?: string; value?: number; awardedDate?: string }>;
  withdrawnDate?: string | null;
}

async function getPublished(id: string): Promise<CfPublished | null> {
  const res = await portalFetch(`${BASE}/api/rest/2/get_published_notice/json/${encodeURIComponent(id)}`, {
    headers: { Accept: "application/json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Contracts Finder HTTP ${res.status}`);
  return (await res.json()) as CfPublished;
}

export async function fetchUkContractsFinderNotice(id: string): Promise<PortalPage> {
  const published = await getPublished(id);
  const notice = published?.notice ? cfToNotice({ ...published.notice, id }) : null;
  return { total: notice ? 1 : 0, items: notice ? [notice] : [] };
}

/** Status values seen on the API: Open, Closed, Awarded, Withdrawn. */
export function cfObservedKind(published: CfPublished): NoticeKind {
  const status = published.notice?.status ?? "";
  if (published.withdrawnDate || status === "Withdrawn") return "CANCELLED";
  if (status === "Awarded" || (published.awards ?? []).length > 0) return "AWARDED";
  if (status === "Closed") return "ARCHIVED";
  return "INITIAL";
}

export async function lookupUkContractsFinderUpdates(id: string): Promise<ObservedNotice | null> {
  const published = await getPublished(id);
  if (!published?.notice) return null;
  const kind = cfObservedKind(published);
  const award = published.awards?.[0];
  return observe(
    published,
    kind,
    id,
    noticeUrl(id),
    published.notice.deadlineDate ?? null,
    kind === "AWARDED" && award
      ? {
          winner_name: award.supplierName?.trim() || null,
          amount: decimalString(award.value),
          currency: "GBP",
          award_date: isoDate(award.awardedDate),
          notice_ref: id,
        }
      : undefined
  );
}
