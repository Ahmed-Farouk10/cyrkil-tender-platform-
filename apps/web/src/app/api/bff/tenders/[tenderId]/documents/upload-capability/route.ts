import { type NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

/** How large a tender document may be on this server, and whether large files go straight to storage. */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ tenderId: string }> }
): Promise<NextResponse> {
  const { tenderId } = await context.params;
  return proxyCoreApiJson(`/api/v1/tenders/${encodeURIComponent(tenderId)}/documents/upload-capability`, {
    method: "GET",
  });
}
