/** Countries by name (EN / FR / AR) and the regions a question may name. Deterministic. */
import { ISO2_CODES } from "./portalNormalize";
import { foldText } from "./sectors";

const codes = (list: string) => list.split(" ");

export const REGIONS: Record<string, { en: string; fr: string; aliases: string[]; countries: string[] }> = {
  AFRICA: {
    en: "Africa",
    fr: "Afrique",
    aliases: ["africa", "african", "afrique", "africain", "africaine", "إفريقيا", "أفريقيا"],
    countries: codes(
      "DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU MA MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG TN UG ZM ZW"
    ),
  },
  EUROPE: {
    en: "Europe",
    fr: "Europe",
    aliases: ["europe", "european", "european union", "union européenne", "أوروبا"],
    countries: codes(
      "AL AD AT BY BE BA BG HR CY CZ DK EE FI FR DE GR HU IS IE IT XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO SM RS SK SI ES SE CH UA GB VA"
    ),
  },
  MENA: {
    en: "MENA / Middle East",
    fr: "MENA / Moyen-Orient",
    aliases: ["mena", "middle east", "moyen orient", "الشرق الأوسط"],
    countries: codes("AE BH DJ DZ EG IL IQ IR JO KW LB LY MA OM PS QA SA SY TN YE"),
  },
  GCC: {
    en: "GCC",
    fr: "CCG",
    aliases: ["gcc", "gulf states", "gulf countries", "ccg", "pays du golfe", "الخليج"],
    countries: codes("AE BH KW OM QA SA"),
  },
  ASIA: {
    en: "Asia",
    fr: "Asie",
    aliases: ["asia", "asian", "asie", "asiatique", "آسيا"],
    countries: codes("AF AM AZ BD BN BT CN GE HK ID IN JP KG KH KP KR KZ LA LK MM MN MO MV MY NP PH PK SG TH TJ TL TM TW UZ VN"),
  },
  LATAM: {
    en: "Latin America",
    fr: "Amérique latine",
    aliases: ["latin america", "latin american", "latam", "amérique latine", "أمريكا اللاتينية"],
    countries: codes("AR BO BR CL CO CR CU DO EC SV GT HT HN MX NI PA PY PE PR UY VE"),
  },
};

// Names that Intl.DisplayNames does not produce: adjectives, short forms and World Bank spellings.
const ALIASES: Record<string, string> = {
  french: "FR", german: "DE", spanish: "ES", italian: "IT", dutch: "NL", polish: "PL",
  egyptian: "EG", moroccan: "MA", kenyan: "KE", nigerian: "NG", indian: "IN", brazilian: "BR",
  usa: "US", "u s a": "US", "u s": "US", america: "US", american: "US", uk: "GB", britain: "GB",
  ksa: "SA", saudi: "SA", uae: "AE", emirates: "AE", "ivory coast": "CI", drc: "CD",
  "democratic republic of the congo": "CD", "democratic republic of congo": "CD",
  "congo democratic republic of": "CD", "congo republic of": "CG", congo: "CG",
  "egypt arab republic of": "EG", "gambia the": "GM", "yemen republic of": "YE",
  "iran islamic republic of": "IR", "korea republic of": "KR", "lao people s democratic republic": "LA",
  "kyrgyz republic": "KG", "slovak republic": "SK", "russian federation": "RU", "viet nam": "VN",
  "venezuela republica bolivariana de": "VE", "west bank and gaza": "PS", turkiye: "TR", turkey: "TR",
  "cabo verde": "CV", "sao tome and principe": "ST", eswatini: "SZ", swaziland: "SZ",
  "syrian arab republic": "SY", "somalia federal republic of": "SO", "czech republic": "CZ",
  "bosnia and herzegovina": "BA",
};

const NAMES = new Map<string, string>();
for (const lang of ["en", "fr", "ar"]) {
  const display = new Intl.DisplayNames([lang], { type: "region" });
  for (const code of ISO2_CODES) {
    const name = display.of(code);
    if (name && name !== code) NAMES.set(foldText(name.replace(/&/g, lang === "fr" ? " et " : " and ")), code);
  }
}
for (const [name, code] of Object.entries(ALIASES)) NAMES.set(name, code);

export function countryFromName(name: string): string | null {
  return NAMES.get(foldText(name)) ?? null;
}

// Longest first, so "South Africa" and "Equatorial Guinea" win over the shorter names inside them.
const PLACES = [
  ...[...NAMES].map(([name, code]) => ({ name, country: code as string | null, region: null as string | null })),
  ...Object.entries(REGIONS).flatMap(([key, r]) =>
    r.aliases.map((a) => ({ name: foldText(a), country: null, region: key }))
  ),
].sort((a, b) => b.name.length - a.name.length);

/** Countries and the first region named in a question, plus the folded text without those names. */
export function findPlaces(question: string): { countries: string[]; region: string | null; rest: string } {
  // "US" counts only in capitals; in lower case it is the pronoun.
  let rest = ` ${foldText(question.replace(/\bUS\b/g, "usa"))} `;
  const countries: string[] = [];
  let region: string | null = null;
  for (const place of PLACES) {
    const found = ` ${place.name} `;
    if (!rest.includes(found)) continue;
    rest = rest.split(found).join(" ");
    if (place.country && !countries.includes(place.country)) countries.push(place.country);
    region ??= place.region;
  }
  return { countries, region, rest: rest.trim() };
}
