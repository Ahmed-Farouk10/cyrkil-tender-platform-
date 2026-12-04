import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ tenderId: string; fieldId: string }> }
): Promise<NextResponse> {
  const { tenderId, fieldId } = await context.params;
  return proxyCoreApiJson(
    `/api/v1/tenders/${encodeURIComponent(tenderId)}/sector-fields/${encodeURIComponent(fieldId)}/source`,
    { method: "GET" }
  );
}
