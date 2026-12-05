import { NextResponse, type NextRequest } from "next/server";
import { isAuthConfigured, sessionSigningMissing } from "@/lib/authSession";
import { resolveRequestActor } from "@/lib/authSession";
import { isScheduleRequest, SCHEDULE_PATHS } from "@/lib/scheduleAuth";

// Per-user cookie sessions for browsers + admin HTTP Basic Auth for API/Playwright clients.

const PUBLIC_PREFIXES = [
  "/_next/",
  "/favicon.ico",
  "/images/",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/wake",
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
  if (SCHEDULE_PATHS.includes(pathname) && isScheduleRequest(request.headers.get("authorization"))) {
    return NextResponse.next();
  }

  if (!isAuthConfigured()) {
    if (process.env.VERCEL) {
      return new NextResponse("Sign-in is not configured.", { status: 503 });
    }
    if (pathname === "/login") {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  if (sessionSigningMissing()) {
    return new NextResponse("Sign-in is misconfigured: SESSION_SECRET is not set.", { status: 503 });
  }

  // Signature check only: the proxy cannot reach core-api (service bindings are not available here), so a
  // revoked session is refused by every BFF route instead (currentRequestActor checks the session version).
  const isAuthed =
    (await resolveRequestActor({
      cookie: (name) => request.cookies.get(name)?.value,
      authorization: request.headers.get("authorization"),
    })) !== null;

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
