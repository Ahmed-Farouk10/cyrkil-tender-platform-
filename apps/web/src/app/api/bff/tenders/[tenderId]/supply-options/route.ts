import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  const search = request.nextUrl.searchParams.toString();
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/supply-options${search ? `?${search}` : ""}`, { method: "GET" });
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  const search = request.nextUrl.searchParams.toString();
  const body: unknown = await request.json().catch(() => ({}));
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/supply-options${search ? `?${search}` : ""}`, { method: "POST", body, idempotencyKey: request.headers.get("idempotency-key") });
}
