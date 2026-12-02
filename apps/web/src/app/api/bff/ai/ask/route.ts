import { NextResponse, type NextRequest } from "next/server";
import { parseQuestion } from "@/lib/askParse";
import { getAiWorkerBaseUrl } from "@/lib/coreApi";
import { searchAllLivePortals } from "@/lib/livePortals";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const body = (await request.json()) as {
    question?: string;
    lang?: "EN" | "FR" | "AR";
  };
  const question = (body.question ?? "").trim();
  if (question.length < 2) {
    return NextResponse.json(
      { detail: "Question must be at least 2 characters." },
      { status: 422 }
    );
  }
  const lang = body.lang ?? "EN";

  const { q, country } = parseQuestion(question);
  let portalResult = await searchAllLivePortals({ q, country, limit: 8 });
  if (portalResult.items.length === 0 && q.includes(" ")) {
    const firstWord = q.split(" ")[0];
    portalResult = await searchAllLivePortals({ q: firstWord, country, limit: 8 });
  }

  const noticesForAi = portalResult.items.slice(0, 8).map((n) => ({
    external_ref: n.external_ref,
    portal: n.portal,
    title: n.title,
    buyer_name: n.buyer_name,
    country: n.country,
    published_on: n.published_on,
    deadline: n.deadline,
    official_url: n.official_url,
  }));

  try {
    const aiRes = await fetch(`${getAiWorkerBaseUrl()}/ask-grounded`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question,
        notices: noticesForAi,
        response_lang: lang,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });

    if (aiRes.ok) {
      const aiBody = (await aiRes.json()) as Record<string, unknown>;
      return NextResponse.json({
        ...aiBody,
        extracted_query: q,
        extracted_country: country,
        notices: portalResult.items,
      });
    }
  } catch {
    // Fall through to deterministic grounded fallback if AI worker is unreachable
  }

  const fallbackAnswer =
    portalResult.items.length === 0
      ? "No matching live official tenders were found for this query across the connected portals."
      : [
          `Verified live official tenders (${portalResult.items.length} matching notices):`,
          ...portalResult.items
            .slice(0, 8)
            .map(
              (n) =>
                `- [${n.external_ref}] (${n.portal} · ${n.country}) — ${n.title} | Buyer: ${n.buyer_name}`
            ),
        ].join("\n");

  return NextResponse.json({
    question,
    extracted_query: q,
    extracted_country: country,
    answer: fallbackAnswer,
    grounding_status:
      portalResult.items.length === 0
        ? "NO_MATCHING_NOTICES"
        : "DETERMINISTIC_FALLBACK",
    cited_refs: portalResult.items.slice(0, 8).map((n) => n.external_ref),
    rejected_ungrounded_refs: [],
    provider: "deterministic",
    ai_disclosure: "AI SYSTEM — NOT A HUMAN",
    notices: portalResult.items,
  });
}
