import type { LivePortalId } from "./livePortals";

/**
 * Every tender source the product names, connected or not, and the rule that turns them into a
 * per-country coverage level. Plain data, no network: the last-update times come from core-api.
 */

type Text = { en: string; fr: string };

export type SourceKind = "international" | "development_bank" | "regional" | "national_portal" | "state_company" | "private";

export type NotConnectedReason =
  | "supplier_login"
  | "no_official_feed"
  | "needs_consent"
  | "official_feed_not_built"
  | "not_built";

export interface TenderSource {
  id: string;
  name: string;
  kind: SourceKind;
  /** ISO2 codes, or "*" for a multilateral source that can publish for any borrower country. */
  countries: string[] | "*";
  portal?: LivePortalId;
  reason?: NotConnectedReason;
  /** Sector, for state companies. */
  sector?: Text;
}

export const REASONS: Record<NotConnectedReason, Text> = {
  supplier_login: {
    en: "Tenders are only shown to registered suppliers after sign-in",
    fr: "Appels d'offres visibles seulement par les fournisseurs inscrits",
  },
  no_official_feed: {
    en: "No official API or open-data feed; reading the website would be scraping",
    fr: "Aucune API ni donnée ouverte officielle ; lire le site serait du scraping",
  },
  needs_consent: {
    en: "Needs registration and the owner's written consent to reuse",
    fr: "Nécessite une inscription et l'accord écrit de l'éditeur",
  },
  official_feed_not_built: {
    en: "Official open data exists; connector not built yet",
    fr: "Données ouvertes officielles disponibles ; connecteur pas encore construit",
  },
  not_built: { en: "Not available yet", fr: "Pas encore disponible" },
};

export const EU_EEA = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT",
  "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO",
];

// shortcut: World Bank FY2026 high-income economies, which borrow little or nothing; refresh yearly.
const HIGH_INCOME = new Set([
  ...EU_EEA, "AD", "AE", "AG", "AU", "AW", "BH", "BM", "BN", "BS", "BB", "CA", "CH", "CL", "CW", "FO", "GB",
  "GI", "GL", "GU", "HK", "IM", "JP", "KN", "KR", "KW", "KY", "MC", "MO", "NC", "NZ", "OM", "PA", "PF",
  "PR", "QA", "SA", "SC", "SG", "SM", "SX", "TC", "TT", "TW", "US", "UY", "VG", "VI",
]);

const SECTORS = {
  oil: { en: "Oil and gas", fr: "Pétrole et gaz" },
  power: { en: "Electricity", fr: "Électricité" },
  water: { en: "Water", fr: "Eau" },
  air: { en: "Aviation", fr: "Aviation" },
  rail: { en: "Railways", fr: "Chemins de fer" },
} satisfies Record<string, Text>;

const company = (id: string, name: string, country: string, sector: Text): TenderSource => ({
  id,
  name,
  kind: "state_company",
  countries: [country],
  reason: "supplier_login",
  sector,
});

export const SOURCES: TenderSource[] = [
  // Connected official sources.
  { id: "TED_EU", name: "TED (EU Official Journal)", kind: "regional", countries: EU_EEA, portal: "TED_EU" },
  { id: "BOAMP_FR", name: "BOAMP", kind: "national_portal", countries: ["FR"], portal: "BOAMP_FR" },
  { id: "SAM_GOV", name: "SAM.gov", kind: "national_portal", countries: ["US"], portal: "SAM_GOV" },
  { id: "UK_CONTRACTS_FINDER", name: "Contracts Finder", kind: "national_portal", countries: ["GB"], portal: "UK_CONTRACTS_FINDER" },
  { id: "PROZORRO_UA", name: "Prozorro", kind: "national_portal", countries: ["UA"], portal: "PROZORRO_UA" },
  { id: "SECOP_CO", name: "SECOP II", kind: "national_portal", countries: ["CO"], portal: "SECOP_CO" },
  { id: "DNCP_PY", name: "DNCP", kind: "national_portal", countries: ["PY"], portal: "DNCP_PY" },
  { id: "CANADABUYS_CA", name: "CanadaBuys", kind: "national_portal", countries: ["CA"], portal: "CANADABUYS_CA" },
  { id: "WORLD_BANK", name: "World Bank", kind: "development_bank", countries: "*", portal: "WORLD_BANK" },

  // International organisations and development banks.
  { id: "UNGM", name: "UNGM (United Nations)", kind: "international", countries: "*", reason: "needs_consent" },
  // Borrowing members of the IDB: Latin America and the Caribbean.
  {
    id: "IDB",
    name: "IDB (Inter-American Development Bank)",
    kind: "development_bank",
    countries: ["AR", "BS", "BB", "BZ", "BO", "BR", "CL", "CO", "CR", "DO", "EC", "SV", "GT", "GY", "HT", "HN", "JM", "MX", "NI", "PA", "PY", "PE", "SR", "TT", "UY", "VE"],
    portal: "IDB",
  },
  { id: "AFDB", name: "African Development Bank", kind: "development_bank", countries: "*", reason: "no_official_feed" },
  { id: "ADB", name: "Asian Development Bank", kind: "development_bank", countries: "*", reason: "no_official_feed" },
  { id: "EBRD", name: "EBRD", kind: "development_bank", countries: "*", reason: "no_official_feed" },
  { id: "ISDB", name: "Islamic Development Bank", kind: "development_bank", countries: "*", reason: "no_official_feed" },
  { id: "EIB", name: "European Investment Bank", kind: "development_bank", countries: "*", reason: "no_official_feed" },
  { id: "AIIB", name: "AIIB", kind: "development_bank", countries: "*", reason: "no_official_feed" },

  // National government portals not yet connected.
  { id: "ETIMAD", name: "Etimad", kind: "national_portal", countries: ["SA"], reason: "supplier_login" },
  { id: "AE_DGEP", name: "Digital Government e-Procurement", kind: "national_portal", countries: ["AE"], reason: "supplier_login" },
  { id: "QA_MONAQASAT", name: "Monaqasat", kind: "national_portal", countries: ["QA"], reason: "no_official_feed" },
  { id: "EG_ETENDERS", name: "e-Tenders Egypt", kind: "national_portal", countries: ["EG"], reason: "no_official_feed" },
  { id: "MA_MARCHES", name: "marchespublics.gov.ma", kind: "national_portal", countries: ["MA"], reason: "no_official_feed" },
  { id: "DZ_BOMOP", name: "BOMOP", kind: "national_portal", countries: ["DZ"], reason: "no_official_feed" },
  { id: "IN_CPPP", name: "CPPP and GeM", kind: "national_portal", countries: ["IN"], reason: "no_official_feed" },
  { id: "BR_PNCP", name: "PNCP", kind: "national_portal", countries: ["BR"], reason: "official_feed_not_built" },
  { id: "NG_NOCOPO", name: "NOCOPO", kind: "national_portal", countries: ["NG"], reason: "no_official_feed" },
  { id: "KE_PPIP", name: "PPIP", kind: "national_portal", countries: ["KE"], reason: "no_official_feed" },
  { id: "ZA_ETENDERS", name: "eTenders", kind: "national_portal", countries: ["ZA"], reason: "no_official_feed" },
  { id: "AU_AUSTENDER", name: "AusTender", kind: "national_portal", countries: ["AU"], reason: "official_feed_not_built" },

  // National companies in oil and gas, electricity, water, aviation and railways.
  company("ARAMCO", "Saudi Aramco", "SA", SECTORS.oil),
  company("SA_SEC", "Saudi Electricity Company", "SA", SECTORS.power),
  company("SA_NWC", "National Water Company", "SA", SECTORS.water),
  company("SA_SAR", "Saudi Arabia Railways", "SA", SECTORS.rail),
  company("ADNOC", "ADNOC", "AE", SECTORS.oil),
  company("AE_DEWA", "DEWA", "AE", SECTORS.power),
  company("AE_ETIHAD_RAIL", "Etihad Rail", "AE", SECTORS.rail),
  company("QATARENERGY", "QatarEnergy", "QA", SECTORS.oil),
  company("QA_KAHRAMAA", "Kahramaa", "QA", SECTORS.water),
  company("SONATRACH", "Sonatrach", "DZ", SECTORS.oil),
  company("SONELGAZ", "Sonelgaz", "DZ", SECTORS.power),
  company("MA_ONEE", "ONEE", "MA", SECTORS.water),
  company("EG_EGPC", "EGPC", "EG", SECTORS.oil),
  company("EG_EEHC", "EEHC", "EG", SECTORS.power),
  company("NG_NNPC", "NNPC", "NG", SECTORS.oil),
  company("KE_KPLC", "Kenya Power", "KE", SECTORS.power),
  company("ZA_ESKOM", "Eskom", "ZA", SECTORS.power),
  company("ZA_TRANSNET", "Transnet", "ZA", SECTORS.rail),
  company("IN_RAILWAYS", "Indian Railways", "IN", SECTORS.rail),
  company("BR_PETROBRAS", "Petrobras", "BR", SECTORS.oil),
  company("FR_EDF", "EDF", "FR", SECTORS.power),
  company("FR_SNCF", "SNCF", "FR", SECTORS.rail),
  company("EMIRATES", "Emirates Group", "AE", SECTORS.air),

  // Requests that buyers would publish inside the platform.
  { id: "PRIVATE_RFQ", name: "Private-sector requests", kind: "private", countries: "*", reason: "not_built" },
];

export type CoverageLevel = "NATIONAL" | "PARTIAL" | "NONE";

/** Which sources can publish tenders for a country. */
export function sourcesForCountry(country: string): TenderSource[] {
  return SOURCES.filter((s) =>
    s.countries === "*"
      ? !(s.id === "WORLD_BANK" && HIGH_INCOME.has(country))
      : s.countries.includes(country)
  );
}

/**
 * NATIONAL: a national government portal of the country is connected.
 * PARTIAL: only regional (TED) or multilateral (World Bank) notices are read for it.
 * NONE: no connected source publishes for it.
 */
export function coverageLevel(country: string): CoverageLevel {
  const connected = sourcesForCountry(country).filter((s) => s.portal);
  if (connected.some((s) => s.kind === "national_portal")) return "NATIONAL";
  return connected.length > 0 ? "PARTIAL" : "NONE";
}

/** ISO 3166-1 countries and territories (obsolete and uninhabited codes left out). */
export const COUNTRY_CODES = (
  "AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY " +
  "BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ " +
  "FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IM IN IQ IR IS " +
  "IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK " +
  "ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL " +
  "PM PN PR PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC " +
  "TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
).split(" ");
