import { NextResponse } from "next/server";
import { getCoreApiBaseUrl } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

// Public (the sign-in page calls it before anyone is signed in), so a recent success is reused: callers cannot
// keep the database awake by hammering this route.
const READY_REUSE_MS = 60_000;
let lastReadyAt = 0;

/** Wakes the database while the person types their password. Answers once it is ready, or says it is not. */
export async function GET(): Promise<NextResponse> {
  if (Date.now() - lastReadyAt < READY_REUSE_MS) return NextResponse.json({ ready: true });
  try {
    const res = await fetch(`${await getCoreApiBaseUrl()}/readyz`, {
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    if (res.ok) lastReadyAt = Date.now();
    return NextResponse.json({ ready: res.ok }, { status: res.ok ? 200 : 503 });
  } catch {
    return NextResponse.json({ ready: false }, { status: 503 });
  }
}
