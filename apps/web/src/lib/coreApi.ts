import { cookies, headers as requestHeaders } from "next/headers";
import { NextResponse } from "next/server";
import { resolveRequestActor } from "@/lib/authSession";
import { DEFAULT_TENANT_ID } from "@/lib/demoConfig";
import type { DemoActor } from "@/lib/types";

// Covers a suspended database waking (~7 s) plus a cold start.
const DEFAULT_TIMEOUT_MS = 20_000;

const BACKEND_URL_TTL_MS = 30_000;
let backendUrlCache: { value: string | null; at: number } | null = null;

/**
 * Runtime backend URL from Vercel Global Config (item `backend_url`), written by the local
 * tunnel-sync sidecar whenever the quick-tunnel hostname changes, so no redeploy is needed.
 * Returns null when no Global Config is connected (local dev) or it holds no valid URL.
 */
async function getBackendUrlOverride(): Promise<string | null> {
  const connection = process.env.GLOBAL_CONFIG ?? process.env.EDGE_CONFIG;
  if (!connection) return null;
  if (backendUrlCache && Date.now() - backendUrlCache.at < BACKEND_URL_TTL_MS) {
    return backendUrlCache.value;
  }
  let value = backendUrlCache?.value ?? null; // keep the last known URL on a transient failure
  try {
    const url = new URL(connection);
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/items`;
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(2_000) });
    if (res.ok) {
      const items = (await res.json()) as Record<string, unknown>;
      const candidate = items.backend_url;
      value =
        typeof candidate === "string" && candidate.startsWith("https://")
          ? candidate.replace(/\/+$/, "")
          : null;
    }
  } catch {
    // Global Config unreachable: fall through with the last known value.
  }
  backendUrlCache = { value, at: Date.now() };
  return value;
}

export async function getCoreApiBaseUrl(): Promise<string> {
  const override = await getBackendUrlOverride();
  return override ?? (process.env.CORE_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
}

export async function getAnalyticsBaseUrl(): Promise<string> {
  // The tunnel gateway serves /analytics/* on the same host as /api/v1/*.
  const override = await getBackendUrlOverride();
  return override ?? (process.env.ANALYTICS_URL || "http://127.0.0.1:8003").replace(/\/+$/, "");
}

export function getAiWorkerBaseUrl(): string {
  return (process.env.AI_WORKER_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");
}

/** The user of the current request, from the verified session only. */
export async function getSessionActor(): Promise<DemoActor | null> {
  const cookieStore = await cookies();
  return resolveRequestActor({
    cookie: (name) => cookieStore.get(name)?.value,
    authorization: (await requestHeaders()).get("authorization"),
  });
}

export async function buildCoreApiHeaders(options?: {
  includeIdempotency?: boolean;
  idempotencyKey?: string | null;
  contentType?: string;
}): Promise<HeadersInit> {
  const actor = await getSessionActor();
  // The proxy already rejects anonymous requests; never fall back to a default identity here.
  if (!actor) throw new Error("No authenticated session");
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Tenant-ID": DEFAULT_TENANT_ID,
    "X-Actor-ID": actor.id,
    "X-Actor-Role": actor.role,
    "X-Request-ID": crypto.randomUUID(),
  };

  // Only set when the backend sits behind the tunnel gateway (Vercel); plain local dev needs none.
  const bffSecret = process.env.CYRKIL_BFF_SECRET;
  if (bffSecret) {
    headers["X-CYRKIL-BFF-SECRET"] = bffSecret;
  }

  if (options?.contentType) {
    headers["Content-Type"] = options.contentType;
  }

  if (options?.includeIdempotency) {
    headers["Idempotency-Key"] = options.idempotencyKey || crypto.randomUUID();
  }

  return headers;
}

export async function proxyCoreApiJson(
  path: string,
  init: {
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    body?: unknown;
    idempotencyKey?: string | null;
    baseUrl?: string;
    timeoutMs?: number;
  }
): Promise<NextResponse> {
  const url = `${init.baseUrl ?? (await getCoreApiBaseUrl())}${path}`;
  const isMutating = init.method !== "GET";
  const hasBody = init.body !== undefined;

  const headers = await buildCoreApiHeaders({
    includeIdempotency: isMutating,
    idempotencyKey: init.idempotencyKey,
    contentType: hasBody ? "application/json" : undefined,
  });

  try {
    const upstream = await fetch(url, {
      method: init.method,
      headers,
      body: hasBody ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(init.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });

    const rawText = await upstream.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { detail: rawText };
      }
    } else {
      parsed = {};
    }

    return NextResponse.json(parsed, { status: upstream.status });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to reach Core API";
    return NextResponse.json(
      {
        detail: {
          code: "CORE_API_UNREACHABLE",
          message,
        },
      },
      { status: 502 }
    );
  }
}
