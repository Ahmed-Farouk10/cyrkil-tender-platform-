import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson("/api/v1/organisations/gleif/import", {
    method: "POST",
    body,
    idempotencyKey: request.headers.get("idempotency-key"),
  });
}
