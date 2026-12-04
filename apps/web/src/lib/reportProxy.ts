import { NextResponse } from "next/server";
import { buildCoreApiHeaders, getCoreApiBaseUrl } from "@/lib/coreApi";

// Server-only: builds on coreApi's session headers. Renders are small, so this is well inside the limit.
const RENDER_TIMEOUT_MS = 20_000;

/** POSTs a brief to core-api and passes its file through (PDF or Typst source). Errors keep core-api's codes. */
export async function proxyCoreApiFile(path: string, body: unknown): Promise<NextResponse> {
  let upstream: Response;
  try {
    upstream = await fetch(`${await getCoreApiBaseUrl()}${path}`, {
      method: "POST",
      headers: await buildCoreApiHeaders({ contentType: "application/json" }),
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
    });
  } catch {
    return NextResponse.json({ detail: { code: "CORE_API_UNREACHABLE" } }, { status: 502 });
  }
  if (!upstream.ok) {
    const parsed: unknown = await upstream.json().catch(() => ({}));
    return NextResponse.json(parsed, { status: upstream.status });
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
