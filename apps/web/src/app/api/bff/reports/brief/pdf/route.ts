import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiFile } from "@/lib/reportProxy";

export const dynamic = "force-dynamic";

/** The executive brief as a PDF, DRAFT-watermarked until approved. Read-only: nothing is stored. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const body: unknown = await request.json().catch(() => null);
  return proxyCoreApiFile("/api/v1/reports/brief.pdf", body);
}
