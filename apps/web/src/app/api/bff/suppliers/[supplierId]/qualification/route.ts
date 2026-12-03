import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ supplierId: string }> }
): Promise<NextResponse> {
  const { supplierId } = await context.params;
  return proxyCoreApiJson(`/api/v1/suppliers/${encodeURIComponent(supplierId)}/qualification`, { method: "GET" });
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ supplierId: string }> }
): Promise<NextResponse> {
  const { supplierId } = await context.params;
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson(`/api/v1/suppliers/${encodeURIComponent(supplierId)}/qualification`, {
    method: "PUT",
    body,
    idempotencyKey: request.headers.get("idempotency-key"),
  });
}
