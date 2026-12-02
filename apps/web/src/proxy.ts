import { NextResponse, type NextRequest } from "next/server";

// HTTP Basic Auth for the public Vercel deployment. Credentials come only from env vars
// (BASIC_AUTH_USER / BASIC_AUTH_PASSWORD), never from the repo.
// shortcut: shared demo credentials, no per-user accounts; replace with real auth before production use.

function safeEqual(a: string, b: string): boolean {
  // Constant-time over the longer input so length and prefix don't leak through timing.
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function proxy(request: NextRequest): NextResponse {
  const user = process.env.BASIC_AUTH_USER;
  const password = process.env.BASIC_AUTH_PASSWORD;

  if (!user || !password) {
    // Fail closed on Vercel: a missing secret must never publish the app unauthenticated.
    if (process.env.VERCEL) {
      return new NextResponse("Basic auth is not configured.", { status: 503 });
    }
    return NextResponse.next(); // local dev / docker compose: no auth configured
  }

  const header = request.headers.get("authorization") ?? "";
  const expected = `Basic ${btoa(`${user}:${password}`)}`;
  if (safeEqual(header, expected)) {
    return NextResponse.next();
  }

  return new NextResponse("Authentication required.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="CYRKIL Tenders", charset="UTF-8"' },
  });
}
