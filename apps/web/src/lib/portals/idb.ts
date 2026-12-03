import { isoDate, portalFetch, type LivePortalNotice, type PortalPage } from "../livePortals";
import { countryFromName } from "../regions";

/** Inter-American Development Bank procurement notices: official open data on CKAN (no key, CC-BY). */
const API = "https://data.iadb.org/api/3/action/datastore_search";
const RESOURCE_ID = "856aabfd-2c6a-48fb-a8b8-19f3ff443618";
const PORTAL_URL = "https://www.iadb.org/en/how-we-can-work-together/procurement";
/** CKAN cannot filter on the padded type or on deadlines, so the newest matches are read and filtered here. */
const SCAN = 100;
/** A notice without a published deadline counts as open for this many days after publication. */
const NO_DEADLINE_DAYS = 60;

export interface IdbRow {
  noticeid: string;
  /** Padded in the source: "AWARD   ", "GENERAL ". */
  type: string;
  countryname: string;
  projectnumber: string;
  proyecturl?: string;
  noticetitle: string;
  projectname?: string;
  documenturl?: string;
  publicationdate: string;
  deadline: string;
  process_desc?: string;
}

interface CkanSearch {
  success: boolean;
  result?: { records?: IdbRow[] };
}

const isDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Every type except AWARD is an open call; award notices are excluded from search and from import. */
export function isOpenIdbRow(r: IdbRow, today: string): boolean {
  if (r.type.trim() === "AWARD") return false;
  const deadline = r.deadline.trim();
  if (deadline) return deadline >= today;
  const cutoff = new Date(Date.parse(today) - NO_DEADLINE_DAYS * 86_400_000).toISOString().slice(0, 10);
  return (isoDate(r.publicationdate) ?? "") >= cutoff;
}

export function idbToNotice(r: IdbRow): LivePortalNotice | null {
  const ref = r.noticeid?.trim() ?? "";
  const title = r.noticetitle?.replace(/_x000D_/g, "").trim() ?? "";
  if (!/^\d{1,10}$/.test(ref) || !title) return null;
  const projectname = r.projectname?.trim();
  const deadline = r.deadline.trim();
  return {
    id: `idb-${ref}`,
    portal: "IDB",
    external_ref: ref,
    title,
    description: r.process_desc?.trim() || projectname || title,
    // The feed has no executing agency, and the project name is a program title, so the label is the project number.
    buyer_name: projectname || `IDB-financed project ${r.projectnumber.trim()}`,
    // Unknown names (e.g. "REGIONAL") give no country code.
    country: countryFromName(r.countryname) ?? "",
    // IDB publishes no CPV codes.
    cpv_codes: [],
    published_on: isoDate(r.publicationdate),
    deadline: isDate(deadline) ? deadline : null,
    official_url: r.documenturl?.trim() || r.proyecturl?.trim() || PORTAL_URL,
  };
}

async function datastore(params: Record<string, string>): Promise<IdbRow[]> {
  const res = await portalFetch(`${API}?${new URLSearchParams({ resource_id: RESOURCE_ID, ...params })}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`IDB HTTP ${res.status}`);
  const body = (await res.json()) as CkanSearch;
  if (!body.success) throw new Error("IDB datastore error");
  return body.result?.records ?? [];
}

export async function searchIdb(q: string, limit: number): Promise<PortalPage> {
  const params: Record<string, string> = { sort: "publicationdate desc", limit: String(SCAN) };
  if (q && q !== "all") params.q = q;
  const today = new Date().toISOString().slice(0, 10);
  const items = (await datastore(params))
    .filter((r) => isOpenIdbRow(r, today))
    .map(idbToNotice)
    .filter((n): n is LivePortalNotice => n !== null)
    .slice(0, limit);
  return { total: items.length, items };
}

export async function fetchIdbNotice(ref: string): Promise<PortalPage> {
  const row = (await datastore({ filters: JSON.stringify({ noticeid: ref }), limit: "1" })).find(
    (r) => r.type.trim() !== "AWARD"
  );
  const notice = row ? idbToNotice(row) : null;
  return { total: notice ? 1 : 0, items: notice ? [notice] : [] };
}
