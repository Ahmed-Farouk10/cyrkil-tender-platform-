import { NextResponse, type NextRequest } from "next/server";
import {
  getConfiguredAuth,
  SESSION_COOKIE_NAME,
  verifyBasicAuthHeader,
  verifySessionToken,
} from "@/lib/authSession";
import { isScheduleRequest, OUTBOX_DISPATCH_PATH } from "@/lib/scheduleAuth";

// Branded cookie auth for browsers + HTTP Basic Auth for API/Playwright clients.
// Credentials come only from env vars (BASIC_AUTH_USER / BASIC_AUTH_PASSWORD).

const PUBLIC_PREFIXES = [
  "/_next/",
  "/favicon.ico",
  "/images/",
  "/api/auth/login",
  "/api/auth/logout",
];

function isPublicAsset(pathname: string): boolean {
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (isPublicAsset(pathname)) {
    return NextResponse.next();
  }

  // Vercel Schedules sends CRON_SECRET instead of a user login; anything else needs normal auth.
  if (pathname === OUTBOX_DISPATCH_PATH && isScheduleRequest(request.headers.get("authorization"))) {
    return NextResponse.next();
  }

  const configured = getConfiguredAuth();
  if (!configured) {
    if (process.env.VERCEL) {
      return new NextResponse("Basic auth is not configured.", { status: 503 });
    }
    if (pathname === "/login") {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const isAuthed =
    verifyBasicAuthHeader(authHeader, configured.user, configured.password) ||
    (await verifySessionToken(
      sessionCookie,
      configured.user,
      configured.password
    ));

  if (pathname === "/login") {
    if (isAuthed) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  if (isAuthed) {
    return NextResponse.next();
  }

  const accept = request.headers.get("accept") ?? "";
  if (pathname.startsWith("/api/") || !accept.includes("text/html")) {
    return new NextResponse("Authentication required.", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="CYRKIL Tenders", charset="UTF-8"' },
    });
  }

  const loginUrl = new URL("/login", request.url);
  const target = pathname + request.nextUrl.search;
  if (target !== "/" && !target.startsWith("//")) {
    loginUrl.searchParams.set("next", target);
  }
  return NextResponse.redirect(loginUrl);
}
