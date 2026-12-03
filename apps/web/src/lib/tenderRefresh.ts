import { cleanEnv } from "@/lib/authSession";
import { getCoreApiBaseUrl } from "@/lib/coreApi";
import { lookupProcedureUpdates, type LivePortalId } from "@/lib/livePortals";

/** Server-to-server refresh of imported tenders: official portal lookup, then core-api `/observed`. */

const CORE_TIMEOUT_MS = 15_000;

export interface DueTender {
  id: string;
  tenant_id: string;
  source_portal: string;
  external_ref: string;
}

export type RefreshOutcome = "new_version" | "status_changed" | "checked" | "not_observed" | "failed";

export async function callCoreInternal(path: string, token: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "X-Request-ID": crypto.randomUUID(),
  };
  const bffSecret = process.env.CYRKIL_BFF_SECRET;
  if (bffSecret) headers["X-CYRKIL-BFF-SECRET"] = bffSecret;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${await getCoreApiBaseUrl()}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(CORE_TIMEOUT_MS),
  });
}

export interface SourceOutcome {
  source_id: string;
  ok: boolean;
  at?: string;
  item_count?: number;
  error?: string;
}

/** Records whether each official source answered, for the coverage view. Never throws or blocks a search. */
export async function recordSourceOutcomes(outcomes: SourceOutcome[]): Promise<void> {
  const token = cleanEnv(process.env.OUTBOX_DISPATCH_TOKEN);
  if (!token || outcomes.length === 0) return;
  try {
    const res = await callCoreInternal("/api/v1/internal/sources/status", token, { outcomes });
    if (!res.ok) console.warn("source_status_rejected", res.status);
  } catch {
    console.warn("source_status_core_unreachable");
  }
}

/** Never throws, so one portal or one tender failing does not stop a batch. */
export async function refreshTender(tender: DueTender, token: string): Promise<RefreshOutcome> {
  const post = (observed: unknown) =>
    callCoreInternal(`/api/v1/internal/tenders/${encodeURIComponent(tender.id)}/observed`, token, {
      tenant_id: tender.tenant_id,
      observed,
    });
  let failed = false;
  try {
    let observed = null;
    try {
      observed = await lookupProcedureUpdates(tender.source_portal as LivePortalId, tender.external_ref);
    } catch (err: unknown) {
      failed = true;
      // Portal error messages carry a status only, never a URL or key.
      console.warn("tender_refresh_lookup_failed", tender.id, err instanceof Error ? err.message : "error");
    }
    await recordSourceOutcomes([{ source_id: tender.source_portal, ok: !failed, ...(failed && { error: "lookup failed" }) }]);
    let res = await post(observed);
    if (!res.ok && observed) {
      failed = true;
      console.warn("tender_refresh_rejected", tender.id, res.status);
      res = await post(null); // record the attempt so this tender does not block the queue
    }
    if (!res.ok || failed) return "failed";
    const { action } = (await res.json()) as { action: string };
    return action.toLowerCase() as RefreshOutcome;
  } catch {
    console.warn("tender_refresh_core_unreachable", tender.id);
    return "failed";
  }
}
