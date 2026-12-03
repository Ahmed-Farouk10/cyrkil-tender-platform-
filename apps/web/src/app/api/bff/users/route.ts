import { NextResponse, type NextRequest } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return proxyCoreApiJson("/api/v1/users", { method: "GET" });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { detail: "Invalid JSON payload" },
      { status: 400 }
    );
  }

  const idempotencyKey = request.headers.get("Idempotency-Key");
  return proxyCoreApiJson("/api/v1/users", {
    method: "POST",
    body,
    idempotencyKey,
  });
}
