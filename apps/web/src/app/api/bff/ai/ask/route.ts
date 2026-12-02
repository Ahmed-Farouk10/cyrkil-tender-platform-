import { NextResponse, type NextRequest } from "next/server";
import { getAiWorkerBaseUrl } from "@/lib/coreApi";
import { searchAllLivePortals } from "@/lib/livePortals";

export const dynamic = "force-dynamic";

const COUNTRY_PATTERNS: Array<[RegExp, string]> = [
  [/\begypt\b/i, "EG"],
  [/\bfrance\b|\bfrench\b/i, "FR"],
  [/\bgermany\b|\bgerman\b/i, "DE"],
  [/\b(?:usa|u\.s\.|united states|america|american)\b/i, "US"],
  [/\bspain\b|\bspanish\b/i, "ES"],
  [/\bitaly\b|\bitalian\b/i, "IT"],
  [/\bmorocco\b|\bmaroc\b/i, "MA"],
  [/\bkenya\b/i, "KE"],
  [/\bnigeria\b/i, "NG"],
  [/\bsaudi\b|\bksa\b/i, "SA"],
  [/\bindia\b/i, "IN"],
  [/\bbrazil\b/i, "BR"],
  [/\bpoland\b/i, "PL"],
  [/\bnetherlands\b|\bdutch\b/i, "NL"],
];

const STOP_WORDS = new Set([
  "which",
  "what",
  "where",
  "when",
  "who",
  "are",
  "is",
  "the",
  "a",
  "an",
  "in",
  "for",
  "on",
  "of",
  "to",
  "and",
  "or",
  "this",
  "month",
  "year",
  "today",
  "currently",
  "open",
  "active",
  "live",
  "tender",
  "tenders",
  "opportunities",
  "opportunity",
  "procurement",
  "contract",
  "contracts",
  "show",
  "find",
  "list",
  "me",
  "please",
  "any",
  "africa",
  "europe",
  "egypt",
  "france",
  "french",
  "germany",
  "german",
  "usa",
  "united",
  "states",
  "spain",
  "italy",
  "morocco",
  "kenya",
  "nigeria",
  "saudi",
  "india",
  "brazil",
  "poland",
  "netherlands",
]);

function parseQuestion(question: string): { q: string; country: string } {
  let country = "ALL";
  for (const [regex, code] of COUNTRY_PATTERNS) {
    if (regex.test(question)) {
      country = code;
      break;
    }
  }

  const tokens = question
    .toLowerCase()
    .replace(/[^a-z0-9.\s-]/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));

  const q = tokens.slice(0, 3).join(" ") || "all";
  return { q, country };
}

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
