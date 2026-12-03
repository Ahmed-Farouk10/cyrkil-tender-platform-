// Self-check: the TypeScript and Python sector tables are identical. Run from the repo root: npx tsx tests/sectors_parity.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  cpvPrefixesForSector,
  noticeMatchesSector,
  SECTORS,
  sectorForCpv,
  sectorForHs,
  sectorFromText,
} from "../apps/web/src/lib/sectors";

const block = (path: string, open: RegExp) => {
  const source = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  const match = source.match(open);
  assert.ok(match, `no SECTOR_TABLE in ${path}`);
  return match[1].trim();
};
assert.equal(
  block("apps/web/src/lib/sectors.ts", /SECTOR_TABLE = `([^`]*)`/),
  block("services/core-api/app/modules/tenders/sectors.py", /SECTOR_TABLE = """([\s\S]*?)"""/)
);

assert.equal(SECTORS.length, 42);
assert.equal(new Set(SECTORS.map((s) => s.id)).size, 42);
const prefixes = SECTORS.flatMap((s) => s.cpv);
assert.equal(new Set(prefixes).size, prefixes.length);
// Every CPV 2008 division belongs to a sector.
const DIVISIONS =
  "03 09 14 15 16 18 19 22 24 30 31 32 33 34 35 37 38 39 41 42 43 44 45 48 50 51 55 60 63 64 65 66 70 71 72 73 75 76 77 79 80 85 90 92 98";
for (const d of DIVISIONS.split(" ")) assert.ok(sectorForCpv(`${d}000000`), `CPV division ${d}`);

assert.equal(sectorForCpv("24440000"), "fertilisers");
assert.equal(sectorForCpv("24000000-4"), "chemicals");
assert.equal(sectorForCpv("NAICS 325311"), null);
assert.deepEqual(cpvPrefixesForSector("fertilisers"), ["2441", "2442", "2443", "2444"]);
assert.equal(sectorForCpv("24455000"), "chemicals"); // disinfectants are agro-chemicals, not fertilisers
assert.equal(sectorForHs("8413.70"), "industrial-machinery");
assert.equal(sectorForHs("8471"), "it-hardware");
assert.equal(sectorForHs("3102"), "fertilisers");
assert.equal(sectorFromText("Supply of fertilisers"), "fertilisers");
assert.equal(sectorFromText("Achat d'engrais"), "fertilisers");
assert.equal(sectorFromText("توريد الأسمدة"), "fertilisers");
assert.equal(sectorFromText("water pumps"), "industrial-machinery");
assert.equal(sectorFromText("nothing to see"), null);
assert.equal(noticeMatchesSector(["24440000"], "", "chemicals"), true);
assert.equal(noticeMatchesSector(["45000000"], "fertilizer store", "fertilisers"), false);
assert.equal(noticeMatchesSector(["RFB"], "Procurement of fertilizer", "fertilisers"), true);

console.log("sectors parity OK");
