import type { NextRequest } from "next/server";

/** The lang and context query values of a brief request, passed through to core-api. Anything else is dropped. */
export function execBriefQuery(request: NextRequest): string {
  const lang = request.nextUrl.searchParams.get("lang") === "fr" ? "fr" : "en";
  const query = new URLSearchParams({ lang });
  const raw = request.nextUrl.searchParams.get("context");
  if (raw) query.set("context", raw);
  return `?${query}`;
}
