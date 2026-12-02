import type { NextRequest, NextResponse } from "next/server";
import { getAiWorkerBaseUrl, proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const body = await request.json();
  return proxyCoreApiJson("/extract/hs-match", {
    method: "POST",
    body,
    baseUrl: getAiWorkerBaseUrl(),
    timeoutMs: 25_000,
  });
}
