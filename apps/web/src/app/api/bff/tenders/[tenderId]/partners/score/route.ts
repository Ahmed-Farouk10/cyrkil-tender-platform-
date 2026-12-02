import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/partners/score`,
    { method: "GET" }
  );
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/partners/score`,
    {
      method: "POST",
      body,
      idempotencyKey: request.headers.get("idempotency-key"),
    }
  );
}
