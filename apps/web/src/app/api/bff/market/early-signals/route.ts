import { NextResponse } from "next/server";
import { loadWorldBankPipeline } from "@/lib/earlySignals";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const items = await loadWorldBankPipeline();
    return NextResponse.json({ source: "World Bank Projects API", total: items.length, items });
  } catch {
    // The upstream error is not passed on, so no upstream detail reaches the browser.
    return NextResponse.json(
      { error: "World Bank projects are unavailable right now.", items: [] },
      { status: 503 }
    );
  }
}
