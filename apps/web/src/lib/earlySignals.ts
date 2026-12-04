/**
 * Early signals: World Bank projects being prepared or financed. They are not open tenders, so they are shown
 * on their own and never mixed into the tender list or search.
 */

export const WORLD_BANK_PIPELINE_URL =
  "https://search.worldbank.org/api/v2/projects?format=json&status_exact=Pipeline&rows=50&fl=id,project_name,countryname,totalamt,boardapprovaldate,status,url";

const PROJECT_PAGE = "https://projects.worldbank.org/en/projects-operations/project-detail/";
const TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export interface EarlySignal {
  id: string;
  project: string;
  country: string | null;
  /** The amount as the World Bank publishes it. Null when it publishes none ("0" or blank). */
  amount: string | null;
  status: string | null;
  board_approval_on: string | null;
  official_url: string;
}

type RawProject = Record<string, unknown>;

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function country(value: unknown): string | null {
  return Array.isArray(value) ? text(value[0]) : text(value);
}

function amount(value: unknown): string | null {
  const raw = text(value);
  return raw !== null && Number(raw) > 0 ? raw : null;
}

/**
 * Reads the World Bank projects response. The API returns `projects` as an object keyed by project id,
 * so both that shape and a plain array are accepted. Rows without an id or a name are dropped.
 */
export function parseWorldBankPipeline(body: unknown): EarlySignal[] {
  if (typeof body !== "object" || body === null) return [];
  const projects = (body as { projects?: unknown }).projects;
  const rows: unknown[] = Array.isArray(projects)
    ? projects
    : typeof projects === "object" && projects !== null
      ? Object.values(projects)
      : [];
  const signals: EarlySignal[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const project = row as RawProject;
    const id = text(project.id);
    const name = text(project.project_name);
    if (id === null || name === null) continue;
    const url = text(project.url);
    signals.push({
      id,
      project: name,
      country: country(project.countryname),
      amount: amount(project.totalamt),
      status: text(project.status),
      board_approval_on: text(project.boardapprovaldate),
      official_url:
        url !== null && url.startsWith("https://projects.worldbank.org/")
          ? url
          : `${PROJECT_PAGE}${encodeURIComponent(id)}`,
    });
  }
  return signals;
}

// shortcut: per-instance cache, move to a shared cache if traffic grows
let cached: { at: number; items: EarlySignal[] } | null = null;

/** Fetches the pipeline with a 15 s timeout and one retry (network error, 429 or 5xx), cached for 6 hours. */
export async function loadWorldBankPipeline(): Promise<EarlySignal[]> {
  if (cached !== null && Date.now() - cached.at < CACHE_TTL_MS) return cached.items;
  let lastError: unknown = new Error("World Bank projects unavailable");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 300 + Math.random() * 400));
    try {
      const res = await fetch(WORLD_BANK_PIPELINE_URL, {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) {
        const items = parseWorldBankPipeline(await res.json());
        cached = { at: Date.now(), items };
        return items;
      }
      lastError = new Error(`World Bank projects returned ${res.status}`);
      if (res.status < 500 && res.status !== 429) break;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}
