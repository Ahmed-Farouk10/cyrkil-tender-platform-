import { NextResponse, type NextRequest } from "next/server";
import { comtradeCode, getImportMarkets } from "@/lib/comtrade";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const hs = comtradeCode(request.nextUrl.searchParams.get("hs") ?? "");
  if (!hs) return NextResponse.json({ detail: "'hs' takes an HS code of 2 to 10 digits." }, { status: 422 });
  return NextResponse.json(await getImportMarkets(hs));
}
