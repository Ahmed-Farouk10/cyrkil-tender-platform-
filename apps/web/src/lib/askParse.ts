/** Deterministic reading of an Ask question: places, time window, sector, "open" and keywords. */
import { findPlaces, REGIONS } from "./regions";
import { foldText, sectorById, sectorFromText, stripSectorWords } from "./sectors";

const STOP_WORDS = new Set(
  (
    "which what where when who are is the a an in for on of to and or this that month week year today currently " +
    "open active live tender tenders opportunity opportunities procurement contract contracts show find list me " +
    "please any all there do does can you we with from by at near closing close closes deadline before within " +
    "next days day notice notices supply supplies " +
    "appel appels offre offres quel quels quelle quelles sont est ouvert ouverts ouverte ouvertes en cours " +
    "le la les de des du un une au aux dans pour ce cette ci avec sur mois semaine jours montrez trouvez moi"
  ).split(" ")
);

export interface ParsedQuestion {
  /** Keywords left after the places, time words and sector words; "all" when none. */
  q: string;
  /** One ISO2 code, or "ALL". */
  country: string;
  /** The ISO2 set when the question names a region or several countries; otherwise empty. */
  countries: string[];
  region: string | null;
  sector: string | null;
  /** Last deadline day included, YYYY-MM-DD (UTC); null when no time window is asked for. */
  closingBy: string | null;
  openOnly: boolean;
}

/** True when the question asks only for tenders that can still be bid on. */
export function asksForOpen(question: string): boolean {
  return /\b(open|active|current|currently|live|ouverte?s?|en cours)\b|مفتوح/i.test(question);
}

const DAY_MS = 86_400_000;
const inDays = (now: Date, days: number) => now.getTime() + days * DAY_MS;

// Matched against folded text (lower case, no accents or punctuation).
const WINDOWS: Array<[RegExp, (now: Date, count: number) => number]> = [
  [/\b(?:next|coming) (\d{1,3}) days?\b/, inDays],
  [/\b(\d{1,3}) prochains jours\b/, inDays],
  [/\bprochains (\d{1,3}) jours\b/, inDays],
  // Weeks end on Sunday.
  [/\bthis week\b|\bcette semaine\b|هذا الاسبوع/, (now) => inDays(now, (7 - now.getUTCDay()) % 7)],
  [/\bthis month\b|\bce mois(?: ci)?\b|هذا الشهر/, (now) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)],
];

export function parseQuestion(question: string, now: Date = new Date()): ParsedQuestion {
  const places = findPlaces(question);
  let rest = places.rest;

  let closingBy: string | null = null;
  for (const [pattern, end] of WINDOWS) {
    const m = rest.match(pattern);
    if (!m) continue;
    closingBy = new Date(end(now, Number(m[1]))).toISOString().slice(0, 10);
    rest = rest.replace(pattern, " ");
    break;
  }

  const sector = sectorFromText(rest);
  if (sector) rest = stripSectorWords(rest, sector);

  const regionCountries = places.region ? REGIONS[places.region].countries : [];
  const set = [...new Set([...regionCountries, ...places.countries])];
  const single = set.length === 1 ? set[0] : null;

  // Portals are searched with Latin keywords only.
  const q = foldText(rest)
    .split(" ")
    .filter((tok) => tok.length >= 2 && /^[a-z0-9]+$/.test(tok) && !STOP_WORDS.has(tok))
    .join(" ");

  return {
    q: q || "all",
    country: single ?? "ALL",
    countries: single ? [] : set,
    region: places.region,
    sector,
    closingBy,
    openOnly: closingBy !== null || asksForOpen(question),
  };
}

/** The line telling the reader which filters ran, e.g. "Open, Africa (54 countries), Fertilisers". */
export function describeFilters(parsed: ParsedQuestion, lang: "EN" | "FR" | "AR"): string {
  const locale = lang === "FR" ? "fr" : "en";
  const fr = locale === "fr";
  const names = new Intl.DisplayNames([locale], { type: "region" });
  const parts: string[] = [];
  if (parsed.openOnly) parts.push(fr ? "Ouverts" : "Open");
  let listed = parsed.country === "ALL" ? parsed.countries : [parsed.country];
  if (parsed.region) {
    const region = REGIONS[parsed.region];
    parts.push(`${region[locale]} (${region.countries.length} ${fr ? "pays" : "countries"})`);
    listed = listed.filter((c) => !region.countries.includes(c));
  }
  parts.push(...listed.map((c) => names.of(c) ?? c));
  if (parsed.sector) parts.push(sectorById(parsed.sector)![locale]);
  if (parsed.closingBy) {
    const date = new Intl.DateTimeFormat(fr ? "fr-FR" : "en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${parsed.closingBy}T00:00:00Z`));
    parts.push(`${fr ? "clôture au plus tard le" : "closing by"} ${date}`);
  }
  if (parsed.q !== "all") parts.push(`${fr ? "mots-clés" : "keywords"} "${parsed.q}"`);
  return parts.join(", ") || (fr ? "aucun" : "none");
}
