import { NextResponse, type NextRequest } from "next/server";
import { cleanEnv } from "@/lib/authSession";
import { getCoreApiBaseUrl } from "@/lib/coreApi";
import { isScheduleRequest } from "@/lib/scheduleAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Target of the `outbox-dispatch` Vercel Schedule: authenticates the run, then asks core-api to deliver. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isScheduleRequest(request.headers.get("authorization"))) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const token = cleanEnv(process.env.OUTBOX_DISPATCH_TOKEN);
  if (!token) {
    return NextResponse.json({ detail: "OUTBOX_DISPATCH_TOKEN is not configured." }, { status: 503 });
  }
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  const bffSecret = process.env.CYRKIL_BFF_SECRET;
  if (bffSecret) headers["X-CYRKIL-BFF-SECRET"] = bffSecret;

  try {
    const upstream = await fetch(`${await getCoreApiBaseUrl()}/api/v1/internal/outbox/dispatch`, {
      method: "POST",
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(55_000),
    });
    return new NextResponse(await upstream.text(), {
      status: upstream.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch {
    return NextResponse.json({ detail: "CORE_API_UNREACHABLE" }, { status: 502 });
  }
}
