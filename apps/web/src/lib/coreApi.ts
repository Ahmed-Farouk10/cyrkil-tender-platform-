import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  ACTOR_COOKIE_NAME,
  DEFAULT_DEMO_ACTOR,
  DEFAULT_TENANT_ID,
  DEMO_ACTORS,
} from "@/lib/demoConfig";
import type { DemoActor, DemoActorKey } from "@/lib/types";

const DEFAULT_TIMEOUT_MS = 10_000;

export function getCoreApiBaseUrl(): string {
  return (process.env.CORE_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
}

export function getAnalyticsBaseUrl(): string {
  return (process.env.ANALYTICS_URL || "http://127.0.0.1:8003").replace(/\/+$/, "");
}

export function resolveDemoActorFromKey(key: string | undefined | null): DemoActor {
  if (key && key in DEMO_ACTORS) {
    return DEMO_ACTORS[key as DemoActorKey];
  }
  return DEFAULT_DEMO_ACTOR;
}

export async function getActiveDemoActor(): Promise<DemoActor> {
  const cookieStore = await cookies();
  const actorKey = cookieStore.get(ACTOR_COOKIE_NAME)?.value;
  return resolveDemoActorFromKey(actorKey);
}

export async function buildCoreApiHeaders(options?: {
  includeIdempotency?: boolean;
  idempotencyKey?: string | null;
  contentType?: string;
}): Promise<HeadersInit> {
  const actor = await getActiveDemoActor();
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
  }
): Promise<NextResponse> {
  const url = `${init.baseUrl ?? getCoreApiBaseUrl()}${path}`;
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
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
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
