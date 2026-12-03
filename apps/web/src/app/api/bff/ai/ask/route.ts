import { NextResponse, type NextRequest } from "next/server";
import { asksForOpen, parseQuestion } from "@/lib/askParse";
import { getAiWorkerBaseUrl } from "@/lib/coreApi";
import { searchAllLivePortals } from "@/lib/livePortals";
import { splitByDeadline } from "@/lib/portalNormalize";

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
  const openOnly = asksForOpen(question);
  const search = async (query: string) => {
    // Ask for more when filtering, since closed notices use up result slots.
    const { items } = await searchAllLivePortals({ q: query, country, limit: openOnly ? 20 : 8 });
    if (!openOnly) return { items, undated: 0 };
    const { open, undated } = splitByDeadline(items);
    return { items: open.slice(0, 8), undated };
  };
  let found = await search(q);
  if (found.items.length === 0 && q.includes(" ")) {
    found = await search(q.split(" ")[0]);
  }
  const { items, undated } = found;
  const undatedNote =
    undated === 0
      ? ""
      : lang === "FR"
        ? `\n\nAvis sans date limite publiée, écartés car leur ouverture ne peut être confirmée : ${undated}.`
        : `\n\nNotices left out because they publish no deadline, so they cannot be confirmed open: ${undated}.`;

  const noticesForAi = items.map((n) => ({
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
        answer: `${aiBody.answer}${undatedNote}`,
        extracted_query: q,
        extracted_country: country,
        notices: items,
      });
    }
  } catch {
    // Fall through to deterministic grounded fallback if AI worker is unreachable
  }

  const fallbackAnswer =
    items.length === 0
      ? "No matching live official tenders were found for this query across the connected portals."
      : [
          `Verified live official tenders (${items.length} matching notices):`,
          ...items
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
    answer: `${fallbackAnswer}${undatedNote}`,
    grounding_status:
      items.length === 0
        ? "NO_MATCHING_NOTICES"
        : "DETERMINISTIC_FALLBACK",
    cited_refs: items.map((n) => n.external_ref),
    rejected_ungrounded_refs: [],
    provider: "deterministic",
    ai_disclosure: "AI SYSTEM — NOT A HUMAN",
    notices: items,
  });
}
