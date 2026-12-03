// Self-check for the AI ask question parser. Run from the repo root: npx tsx tests/ask_parse.check.ts
import assert from "node:assert/strict";
import { asksForOpen, describeFilters, parseQuestion } from "../apps/web/src/lib/askParse";
import { splitByDeadline } from "../apps/web/src/lib/portalNormalize";

const asked = new Date("2026-12-03T12:00:00Z");
const pick = (question: string) => {
  const { q, country, sector, region, closingBy, openOnly } = parseQuestion(question, asked);
  return { q, country, sector, region, closingBy, openOnly };
};
const plain = { country: "ALL", sector: null, region: null, closingBy: null, openOnly: false };

// The example question: region, sector, window and "open" are all read; nothing is left as a keyword.
const fertiliser = parseQuestion("Which fertiliser tenders are open in Africa this month?", asked);
assert.equal(fertiliser.sector, "fertilisers");
assert.equal(fertiliser.region, "AFRICA");
assert.equal(fertiliser.countries.length, 54);
assert.equal(fertiliser.closingBy, "2026-12-31");
assert.equal(fertiliser.openOnly, true);
assert.equal(fertiliser.q, "all");
assert.equal(describeFilters(fertiliser, "EN"), "Open, Africa (54 countries), Fertilisers, closing by 31 Dec 2026");

// Keywords are no longer cut to three.
assert.deepEqual(pick("industrial dewatering inverter control cabinets"), {
  ...plain,
  q: "industrial dewatering inverter control cabinets",
});
// Stop-word removal.
assert.deepEqual(pick("Which active tenders are currently open for medical equipment please?"), {
  ...plain,
  q: "all",
  sector: "medical",
  openOnly: true,
});
// Countries by any name, EN or FR; "US" only in capitals.
assert.equal(pick("Show me railway signaling contracts in France").country, "FR");
assert.equal(pick("USA hospital IT infrastructure").country, "US");
assert.equal(pick("What electronics tenders are open in the US?").country, "US");
assert.equal(pick("show us pumps").country, "ALL");
assert.equal(pick("tenders in Senegal").country, "SN");
assert.equal(pick("appels d'offres en Côte d'Ivoire").country, "CI");
assert.equal(pick("tenders in Equatorial Guinea").country, "GQ");
assert.equal(pick("tenders in South Africa").country, "ZA");
assert.equal(pick("tenders in South Africa").region, null);
assert.equal(pick("مناقصات في مصر").country, "EG");
assert.deepEqual(parseQuestion("tenders in Kenya and Uganda", asked).countries.sort(), ["KE", "UG"]);
// Regions.
assert.equal(parseQuestion("tenders in the GCC", asked).countries.length, 6);
assert.equal(pick("solar projects in the Middle East").region, "MENA");
assert.equal(pick("appels d'offres en Amérique latine").region, "LATAM");
assert.equal(pick("road works in Asia").region, "ASIA");
assert.equal(pick("pumps in Europe").region, "EUROPE");
// Time windows set a last deadline day and imply "open". 2026-12-03 is a Thursday.
assert.equal(pick("tenders closing this week").closingBy, "2026-12-06");
assert.equal(pick("tenders closing in the next 30 days").closingBy, "2027-01-02");
assert.equal(pick("appels d'offres d'engrais ce mois-ci").closingBy, "2026-12-31");
assert.equal(pick("tenders closing this week").openOnly, true);
// Sector words in French and Arabic.
assert.equal(pick("Appels d'offres Maroc solaire").sector, "energy-fuels");
assert.equal(pick("Appels d'offres Maroc solaire").country, "MA");
assert.equal(pick("مناقصات الأسمدة").sector, "fertilisers");
assert.equal(
  describeFilters(parseQuestion("appels d'offres d'engrais ouverts en Afrique", asked), "FR"),
  "Ouverts, Afrique (54 pays), Engrais"
);
// Empty / whitespace-only question falls back to defaults.
assert.deepEqual(pick(""), { ...plain, q: "all" });
assert.deepEqual(pick("   "), { ...plain, q: "all" });

// Open-tender intent.
assert.equal(asksForOpen("Which water tenders are open in Egypt?"), true);
assert.equal(asksForOpen("Appels d'offres ouverts au Maroc"), true);
assert.equal(asksForOpen("Show me railway signaling contracts in France"), false);
assert.equal(asksForOpen("OpenStack hosting contracts"), false);

// Deadline filter: past ones are closed, missing or unreadable ones are never "open".
const now = new Date("2026-12-03T12:00:00Z");
const notices = [
  "2024-09-03T12:00:00",
  "2023-05-30",
  "2027-01-12T12:00:00",
  "2026-12-04+01:00", // TED date with a zone and no time
  "2026-12-03+14:00", // that day has already ended there
  "2026-12-03", // date only: open through the day
  "2026-12-03T13:00:00+02:00",
  null,
  "See notice",
].map((deadline) => ({ deadline }));
const split = splitByDeadline(notices, now);
assert.deepEqual(
  split.open.map((n) => n.deadline),
  ["2027-01-12T12:00:00", "2026-12-04+01:00", "2026-12-03"]
);
assert.equal(split.undated, 2);

console.log("ask parse OK");
