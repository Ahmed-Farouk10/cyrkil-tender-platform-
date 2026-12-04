import type { NextRequest, NextResponse } from "next/server";
import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return proxyCoreApiJson("/api/v1/organisations/evidence-documents", { method: "GET" });
}
