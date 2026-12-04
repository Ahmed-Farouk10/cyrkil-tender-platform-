import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return proxyCoreApiJson("/api/v1/organisations", { method: "GET" });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson("/api/v1/organisations", {
    method: "POST",
    body,
    idempotencyKey: request.headers.get("idempotency-key"),
  });
}
