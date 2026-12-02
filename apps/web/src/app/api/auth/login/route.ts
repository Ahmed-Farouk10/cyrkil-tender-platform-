import { NextResponse, type NextRequest } from "next/server";
import {
  createSessionToken,
  getConfiguredAuth,
  safeEqual,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
} from "@/lib/authSession";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const configured = getConfiguredAuth();
  if (!configured) {
    if (process.env.VERCEL) {
      return NextResponse.json(
        { error: "Authentication is not configured on this deployment." },
        { status: 503 }
      );
    }
    return NextResponse.json({ ok: true });
  }

  let body: { username?: string; password?: string } = {};
  try {
    body = (await request.json()) as { username?: string; password?: string };
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const username = (body.username ?? "").trim();
  const password = body.password ?? "";

  if (
    !safeEqual(username, configured.user) ||
    !safeEqual(password, configured.password)
  ) {
    return NextResponse.json(
      { error: "Invalid username or password." },
      { status: 401 }
    );
  }

  const token = await createSessionToken(configured.user, configured.password);
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return response;
}
