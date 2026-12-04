import type { NextRequest } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ subjectType: string; subjectId: string }> },
) {
  const { subjectType, subjectId } = await context.params;
  return proxyCoreApiJson(`/api/v1/sanctions/${encodeURIComponent(subjectType)}/${encodeURIComponent(subjectId)}/review`, {
    method: "POST",
    body: await request.json().catch(() => null),
    idempotencyKey: request.headers.get("idempotency-key"),
  });
}
