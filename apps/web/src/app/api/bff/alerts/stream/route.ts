import { NextResponse, type NextRequest } from "next/server";
import { buildCoreApiHeaders, getCoreApiBaseUrl } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<Response> {
  const once = request.nextUrl.searchParams.get("once") ?? "true";
  const params = new URLSearchParams({ once });
  const url = `${await getCoreApiBaseUrl()}/api/v1/alerts/stream?${params.toString()}`;
  const headers = await buildCoreApiHeaders({ includeIdempotency: false });

  try {
    const upstream = await fetch(url, {
      method: "GET",
      headers: {
        ...headers,
        Accept: "text/event-stream",
      },
      cache: "no-store",
      signal: request.signal,
    });

    if (!upstream.ok || !upstream.body) {
      const text = await upstream.text().catch(() => "");
      return NextResponse.json(
        { detail: text || "Failed to open alert stream" },
        { status: upstream.status || 502 }
      );
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to reach Core API SSE";
    return NextResponse.json(
      { detail: { code: "CORE_API_UNREACHABLE", message } },
      { status: 502 }
    );
  }
}
