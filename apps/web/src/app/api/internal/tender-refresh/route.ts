import { NextResponse, type NextRequest } from "next/server";
import { cleanEnv } from "@/lib/authSession";
import { isScheduleRequest } from "@/lib/scheduleAuth";
import { callCoreInternal, refreshTender, type DueTender, type RefreshOutcome } from "@/lib/tenderRefresh";
import { runDueSavedSearches } from "@/lib/savedSearchRun";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const BATCH_SIZE = 20;
// Stop picking up tenders after this long; the rest stay at the front of the queue for the next run.
const BUDGET_MS = 240_000;
// Saved searches run first, within their own share of the budget, so a slow refresh cannot starve them.
const SAVED_SEARCH_BUDGET_MS = 60_000;

/** Target of the `tender-refresh` Vercel Schedule: matches saved searches, then re-checks open imported tenders at their official source. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isScheduleRequest(request.headers.get("authorization"))) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const token = cleanEnv(process.env.OUTBOX_DISPATCH_TOKEN);
  if (!token) {
    return NextResponse.json({ detail: "OUTBOX_DISPATCH_TOKEN is not configured." }, { status: 503 });
  }

  const started = Date.now();
  const savedSearches = await runDueSavedSearches(token, started + SAVED_SEARCH_BUDGET_MS);

  let due: DueTender[];
  try {
    const res = await callCoreInternal(`/api/v1/internal/tenders/due-refresh?limit=${BATCH_SIZE}`, token);
    if (!res.ok) {
      return NextResponse.json({ detail: "DUE_LIST_FAILED", status: res.status }, { status: 502 });
    }
    due = ((await res.json()) as { items: DueTender[] }).items;
  } catch {
    return NextResponse.json({ detail: "CORE_API_UNREACHABLE" }, { status: 502 });
  }

  const counts: Record<RefreshOutcome, number> = {
    new_version: 0,
    status_changed: 0,
    checked: 0,
    not_observed: 0,
    failed: 0,
  };
  let processed = 0;
  // Sequential on purpose: official portals get one request at a time.
  for (const tender of due) {
    if (Date.now() - started > BUDGET_MS) break;
    counts[await refreshTender(tender, token)] += 1;
    processed += 1;
  }
  return NextResponse.json({
    saved_searches: savedSearches,
    due: due.length,
    deferred: due.length - processed,
    ...counts,
  });
}
