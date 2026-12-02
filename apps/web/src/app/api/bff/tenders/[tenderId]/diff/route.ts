import { NextResponse, type NextRequest } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  const fromVersion = request.nextUrl.searchParams.get("from_version") ?? "1";
  const toVersion = request.nextUrl.searchParams.get("to_version") ?? "2";
  const userTimezone = request.nextUrl.searchParams.get("user_timezone") ?? "UTC";
  const params = new URLSearchParams({
    from_version: fromVersion,
    to_version: toVersion,
    user_timezone: userTimezone,
  });
  const upstream = await proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/diff?${params.toString()}`,
    { method: "GET" }
  );
  if (upstream.ok) {
    return NextResponse.json({ has_addendum: true, diff: await upstream.json() });
  }
  if (upstream.status === 404) {
    const body = (await upstream.clone().json()) as { detail?: { code?: string } };
    // Only "base exists, addendum not yet ingested" is a normal state; unknown tenders stay 404.
    if (body.detail?.code === "ADDENDUM_NOT_INGESTED") {
      return NextResponse.json({ has_addendum: false, diff: null });
    }
  }
  return upstream;
}
