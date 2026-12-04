import type { NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

// Today's Workers AI spend against the daily ceiling: the account total and this tenant's share.
export async function GET(): Promise<NextResponse> {
  return proxyCoreApiJson("/api/v1/ai/usage", { method: "GET" });
}
