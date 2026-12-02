import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/enquiries`,
    { method: "GET" }
  );
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  const body = await request.json();
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/enquiries`,
    {
      method: "POST",
      body,
      idempotencyKey: request.headers.get("idempotency-key"),
    }
  );
}
