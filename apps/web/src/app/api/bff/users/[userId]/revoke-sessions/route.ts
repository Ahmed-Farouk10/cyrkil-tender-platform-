import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

/** Ends every session of one user (signatory only; core-api enforces the role). */
export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ userId: string }> }
): Promise<NextResponse> {
  const { userId } = await context.params;
  return proxyCoreApiJson(`/api/v1/users/${encodeURIComponent(userId)}/revoke-sessions`, { method: "POST" });
}
