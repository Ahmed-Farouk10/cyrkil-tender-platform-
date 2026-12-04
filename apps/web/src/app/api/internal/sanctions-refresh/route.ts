import { NextResponse, type NextRequest } from "next/server";
import { cleanEnv } from "@/lib/authSession";
import { getCoreApiBaseUrl } from "@/lib/coreApi";
import { isScheduleRequest } from "@/lib/scheduleAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isScheduleRequest(request.headers.get("authorization"))) {
    return new NextResponse(null, { status: 401 });
  }
  const token = cleanEnv(process.env.OUTBOX_DISPATCH_TOKEN);
  if (!token) {
    return NextResponse.json({ detail: { code: "DISPATCH_TOKEN_UNAVAILABLE" } }, { status: 503 });
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Idempotency-Key": `sanctions-refresh:${new Date().toISOString().slice(0, 10)}`,
    "X-Request-ID": crypto.randomUUID(),
  };
  const bffSecret = process.env.CYRKIL_BFF_SECRET;
  if (bffSecret) headers["X-CYRKIL-BFF-SECRET"] = bffSecret;
  try {
    const upstream = await fetch(`${await getCoreApiBaseUrl()}/api/v1/internal/sanctions/refresh`, {
      method: "POST",
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(150_000),
    });
    if (upstream.ok) return NextResponse.json(await upstream.json());
    return NextResponse.json({ detail: { code: "SANCTIONS_REFRESH_FAILED" } }, { status: 502 });
  } catch {
    return NextResponse.json({ detail: { code: "CORE_API_UNREACHABLE" } }, { status: 502 });
  }
}
