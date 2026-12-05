import { NextResponse, type NextRequest } from "next/server";
import {
  clearLoginAttempts,
  createSessionToken,
  getSessionSecret,
  isAuthConfigured,
  LOGIN_WINDOW_SECONDS,
  matchEnvCredentials,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  takeLoginAttempt,
  type SessionUserPayload,
} from "@/lib/authSession";
import { fetchSessionVersion, getCoreApiBaseUrl } from "@/lib/coreApi";
import { DEFAULT_TENANT_ID, DEMO_ACTORS } from "@/lib/demoConfig";

export const dynamic = "force-dynamic";

interface VerifiedUserPayload {
  id: string;
  username: string;
  full_name: string;
  role: string;
}

/** DB-backed users: core-api checks the password hash. */
/** "unavailable" when the user store did not answer (e.g. the database is waking): not a wrong password. */
async function verifyDbUser(
  username: string,
  password: string
): Promise<Omit<SessionUserPayload, "sv"> | null | "unavailable"> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "X-Tenant-ID": DEFAULT_TENANT_ID,
    "X-Request-ID": crypto.randomUUID(),
  };
  const bffSecret = process.env.CYRKIL_BFF_SECRET;
  if (bffSecret) headers["X-CYRKIL-BFF-SECRET"] = bffSecret;

  try {
    const upstream = await fetch(`${await getCoreApiBaseUrl()}/api/v1/users/verify`, {
      method: "POST",
      headers,
      body: JSON.stringify({ username, password }),
      cache: "no-store",
      // Long enough for a suspended database to wake (core-api waits up to ~7 s for it).
      signal: AbortSignal.timeout(25_000),
    });
    if (upstream.status >= 500) return "unavailable";
    if (!upstream.ok) return null;
    const user = (await upstream.json()) as VerifiedUserPayload;
    return { id: user.id, username: user.username, name: user.full_name, role: user.role };
  } catch {
    return "unavailable";
  }
}

function fail(error: string, status: number, headers?: HeadersInit): NextResponse {
  return NextResponse.json({ error }, { status, headers });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isAuthConfigured() && !process.env.VERCEL) {
    return NextResponse.json({ ok: true });
  }
  if (!getSessionSecret()) {
    return fail("Authentication is not configured on this deployment.", 503);
  }

  let body: { username?: unknown; password?: unknown } | null = null;
  try {
    body = (await request.json()) as { username?: unknown; password?: unknown } | null;
  } catch {
    return fail("Invalid request body.", 400);
  }

  const username = String(body?.username ?? "").trim();
  const password = String(body?.password ?? "");
  if (!username || !password || username.length > 100 || password.length > 200) {
    return fail("Invalid username or password.", 401);
  }

  // Vercel sets x-forwarded-for itself; elsewhere a client can spoof it unless a proxy overwrites it.
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  const attemptKey = `${ip} ${username.toLowerCase()}`;
  if (!takeLoginAttempt(attemptKey)) {
    return fail("Too many failed attempts. Try again in a few minutes.", 429, {
      "Retry-After": String(LOGIN_WINDOW_SECONDS),
    });
  }

  const envKey = matchEnvCredentials(username, password);
  const actor = envKey ? DEMO_ACTORS[envKey] : null;
  const user: Omit<SessionUserPayload, "sv"> | null | "unavailable" = actor
    ? { id: actor.id, username: actor.key, name: actor.name, role: actor.role }
    : await verifyDbUser(username, password);
  if (user === "unavailable") {
    return fail("The database is starting. Try again in a few seconds.", 503);
  }
  if (!user) {
    return fail("Invalid username or password.", 401);
  }
  const sv = await fetchSessionVersion(user.id);
  if (sv === null) {
    return fail("The database is starting. Try again in a few seconds.", 503);
  }
  clearLoginAttempts(attemptKey);

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, await createSessionToken({ ...user, sv }), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return response;
}
