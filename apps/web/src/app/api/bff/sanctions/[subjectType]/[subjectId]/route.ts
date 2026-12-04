import type { NextRequest } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ subjectType: string; subjectId: string }> };

async function path(context: Context): Promise<string> {
  const { subjectType, subjectId } = await context.params;
  return `/api/v1/sanctions/${encodeURIComponent(subjectType)}/${encodeURIComponent(subjectId)}`;
}

export async function GET(_request: NextRequest, context: Context) {
  return proxyCoreApiJson(await path(context), { method: "GET" });
}

export async function POST(request: NextRequest, context: Context) {
  return proxyCoreApiJson(await path(context), {
    method: "POST",
    idempotencyKey: request.headers.get("idempotency-key"),
  });
}
