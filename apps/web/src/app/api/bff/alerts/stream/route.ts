import { NextResponse, type NextRequest } from "next/server";
import { buildCoreApiHeaders, getCoreApiBaseUrl } from "@/lib/coreApi";

export const dynamic = "force-dynamic";
// Long-lived streams are recycled by us at STREAM_WINDOW_MS, before the platform limit can cut them.
export const maxDuration = 60;
const STREAM_WINDOW_MS = 50_000;
const RECONNECT_HINT = new TextEncoder().encode("retry: 2000\n\n");

export async function GET(request: NextRequest): Promise<Response> {
  const once = request.nextUrl.searchParams.get("once") ?? "true";
  const params = new URLSearchParams({ once });
  const url = `${await getCoreApiBaseUrl()}/api/v1/alerts/stream?${params.toString()}`;
  const headers = await buildCoreApiHeaders({ includeIdempotency: false });
  const lastEventId = request.headers.get("last-event-id");

  try {
    const upstream = await fetch(url, {
      method: "GET",
      headers: {
        ...headers,
        Accept: "text/event-stream",
        ...(lastEventId ? { "Last-Event-ID": lastEventId } : {}),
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

    // Re-wrap so an upstream drop (client abort, tunnel blip, function time limit) ends the
    // stream cleanly instead of surfacing as an unhandled error. A clean end makes the browser's
    // EventSource reconnect after `retry` ms without logging anything.
    const reader = upstream.body.getReader();
    let closed = false;
    let recycleTimer: ReturnType<typeof setTimeout> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(RECONNECT_HINT);
        if (once !== "true") {
          recycleTimer = setTimeout(() => {
            if (closed) return;
            closed = true;
            controller.close();
            void reader.cancel().catch(() => undefined);
          }, STREAM_WINDOW_MS);
        }
      },
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (closed) return;
          if (done) {
            closed = true;
            clearTimeout(recycleTimer);
            controller.close();
          } else {
            controller.enqueue(value);
          }
        } catch {
          if (!closed) {
            closed = true;
            clearTimeout(recycleTimer);
            controller.close();
          }
        }
      },
      cancel(reason) {
        closed = true;
        clearTimeout(recycleTimer);
        return reader.cancel(reason);
      },
    });

    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err: unknown) {
    if (request.signal.aborted) {
      return new Response(null, { status: 499 }); // client went away; nothing to report
    }
    const message =
      err instanceof Error ? err.message : "Failed to reach Core API SSE";
    return NextResponse.json(
      { detail: { code: "CORE_API_UNREACHABLE", message } },
      { status: 502 }
    );
  }
}
