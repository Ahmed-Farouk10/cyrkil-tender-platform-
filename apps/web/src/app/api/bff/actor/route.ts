import { NextResponse } from "next/server";
import { getSessionActor } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

/** The signed-in user. Read-only: identity changes only by signing in again. */
export async function GET(): Promise<NextResponse> {
  const actor = await getSessionActor();
  return actor
    ? NextResponse.json(actor, { status: 200 })
    : NextResponse.json({ detail: "Authentication required." }, { status: 401 });
}
