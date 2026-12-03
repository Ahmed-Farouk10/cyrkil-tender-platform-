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

/** True when the question asks only for tenders that can still be bid on. */
export function asksForOpen(question: string): boolean {
  return /\b(open|active|current|currently|live|ouverte?s?|en cours)\b|مفتوح/i.test(question);
}

export function parseQuestion(question: string): { q: string; country: string } {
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
