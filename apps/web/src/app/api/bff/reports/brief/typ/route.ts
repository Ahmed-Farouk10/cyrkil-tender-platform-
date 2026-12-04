import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiFile } from "@/lib/reportProxy";

export const dynamic = "force-dynamic";

/** The same brief as Typst source, for download. Read-only: nothing is stored. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const body: unknown = await request.json().catch(() => null);
  return proxyCoreApiFile("/api/v1/reports/brief.typ", body);
}
