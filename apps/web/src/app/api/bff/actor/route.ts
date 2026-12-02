import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ACTOR_COOKIE_NAME, DEMO_ACTORS } from "@/lib/demoConfig";
import { getActiveDemoActor, resolveDemoActorFromKey } from "@/lib/coreApi";
import type { DemoActorKey } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const actor = await getActiveDemoActor();
  return NextResponse.json(actor, { status: 200 });
}

export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { detail: "Invalid JSON payload" },
      { status: 400 }
    );
  }

  const actorKey =
    typeof body === "object" &&
    body !== null &&
    "actor_key" in body &&
    typeof (body as { actor_key?: unknown }).actor_key === "string"
      ? (body as { actor_key: string }).actor_key
      : "";

  if (!(actorKey in DEMO_ACTORS)) {
    return NextResponse.json(
      { detail: "Unknown demo actor key" },
      { status: 400 }
    );
  }

  const actor = resolveDemoActorFromKey(actorKey as DemoActorKey);
  const cookieStore = await cookies();
  cookieStore.set(ACTOR_COOKIE_NAME, actor.key, {
    httpOnly: false,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });

  return NextResponse.json(actor, { status: 200 });
}
