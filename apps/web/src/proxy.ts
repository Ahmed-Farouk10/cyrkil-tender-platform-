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

// Env values pasted via Windows PowerShell 5.1 can carry a byte-order mark or stray whitespace.
function cleanEnv(value: string | undefined): string | undefined {
  return value?.replace(/^\uFEFF/, "").trim() || undefined;
}

export function proxy(request: NextRequest): NextResponse {
  const user = cleanEnv(process.env.BASIC_AUTH_USER);
  const password = cleanEnv(process.env.BASIC_AUTH_PASSWORD);

  if (!user || !password) {
    // Fail closed on Vercel: a missing secret must never publish the app unauthenticated.
    if (process.env.VERCEL) {
      return new NextResponse("Basic auth is not configured.", { status: 503 });
    }
    return NextResponse.next(); // local dev / docker compose: no auth configured
  }

  const header = request.headers.get("authorization") ?? "";
  // UTF-8 base64 (btoa throws InvalidCharacterError on anything outside Latin-1); the 401
  // challenge declares charset="UTF-8", so browsers send UTF-8 credentials.
  const expected = `Basic ${Buffer.from(`${user}:${password}`, "utf8").toString("base64")}`;
  if (safeEqual(header, expected)) {
    return NextResponse.next();
  }

  return new NextResponse("Authentication required.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="CYRKIL Tenders", charset="UTF-8"' },
  });
}
