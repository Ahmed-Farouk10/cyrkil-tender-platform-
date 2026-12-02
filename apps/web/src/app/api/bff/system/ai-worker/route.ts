import type { NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

// ai-worker is internal-only; this reaches its /healthz via core-api's binding.
export async function GET(): Promise<NextResponse> {
  return proxyCoreApiJson("/api/v1/system/ai-worker", { method: "GET" });
}
