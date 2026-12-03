import { NextResponse, type NextRequest } from "next/server";
import { buildCoreApiHeaders, getCoreApiBaseUrl } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

const fail = (status: number, code: string, message: string) =>
  NextResponse.json({ detail: { code, message } }, { status });

/** The original file of an uploaded tender document, passed through from core-api for the signed-in tenant. */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ tenderId: string; documentId: string }> }
): Promise<NextResponse> {
  const { tenderId, documentId } = await context.params;
  const path = `/api/v1/tenders/${encodeURIComponent(tenderId)}/documents/${encodeURIComponent(documentId)}/file`;

  let upstream: Response;
  try {
    upstream = await fetch(`${await getCoreApiBaseUrl()}${path}`, {
      headers: await buildCoreApiHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return fail(502, "CORE_API_UNREACHABLE", "The tender service did not answer.");
  }
  if (!upstream.ok) {
    const body = await upstream.json().catch(() => ({}));
    return NextResponse.json(body, { status: upstream.status });
  }
  return new NextResponse(await upstream.arrayBuffer(), {
    headers: {
      "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
      "Content-Disposition": upstream.headers.get("content-disposition") ?? "attachment",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
