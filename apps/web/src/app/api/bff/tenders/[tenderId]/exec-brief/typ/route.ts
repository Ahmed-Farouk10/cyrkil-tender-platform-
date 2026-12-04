import type { NextRequest, NextResponse } from "next/server";
import { execBriefQuery } from "@/lib/execBriefQuery";
import { proxyCoreApiFileGet } from "@/lib/reportProxy";

export const dynamic = "force-dynamic";

/** The executive brief as typ, passed through from core-api. Read-only; DRAFT-watermarked until approved. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  return proxyCoreApiFileGet(`/api/v1/tenders/${encodeURIComponent(tenderId)}/exec-brief.typ${execBriefQuery(request)}`);
}
