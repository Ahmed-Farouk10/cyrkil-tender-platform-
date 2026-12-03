// IDB: parses saved official open-data rows and checks the registry entry (run: npx tsx tests/idb.check.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LIVE_PORTAL_REF_PATTERNS } from "../apps/web/src/lib/livePortals";
import { idbToNotice, isOpenIdbRow, type IdbRow } from "../apps/web/src/lib/portals/idb";
import { SOURCES, coverageLevel, sourcesForCountry } from "../apps/web/src/lib/sourceRegistry";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/portals/idb_search.json", import.meta.url), "utf-8")) as {
  result: { records: IdbRow[] };
};
const rows = fixture.result.records;
const TODAY = "2026-12-03";
const byRef = (ref: string): IdbRow => rows.find((r) => r.noticeid === ref)!;

// Fixture rows: the award is excluded, the others map to IDB notices with valid refs and clean titles.
assert.equal(rows.length, 5);
assert.equal(isOpenIdbRow(byRef("39895"), TODAY), false, "AWARD row excluded");
for (const r of rows.filter((row) => isOpenIdbRow(row, TODAY))) {
  const n = idbToNotice(r)!;
  assert.equal(n.portal, "IDB");
  assert.equal(n.id, `idb-${r.noticeid}`);
  assert.ok(LIVE_PORTAL_REF_PATTERNS.IDB.test(n.external_ref), n.external_ref);
  assert.ok(!n.title.includes("_x000D_") && n.title === n.title.trim());
}

// Country names map to ISO2 codes.
assert.equal(idbToNotice(byRef("39892"))!.country, "PE"); // PERU
assert.equal(idbToNotice(byRef("39902"))!.country, "PY"); // PARAGUAY

// An empty deadline is null, and a recent notice without one stays open.
const noDeadline = byRef("39903");
assert.equal(noDeadline.deadline, "");
assert.equal(idbToNotice(noDeadline)!.deadline, null);
assert.equal(isOpenIdbRow(noDeadline, TODAY), true);
assert.equal(isOpenIdbRow({ ...noDeadline, publicationdate: "2026-09-01 08:00:00.000000000" }, TODAY), false, "stale, no deadline");

// Deadlines: past closes, and padded award types are still awards.
assert.equal(isOpenIdbRow({ ...byRef("39892"), deadline: "2026-12-02" }, TODAY), false, "closed deadline");
assert.equal(isOpenIdbRow({ ...noDeadline, type: "AWARD   " }, TODAY), false, "padded AWARD");

// Title cleanup, ref pattern and the buyer label.
assert.equal(idbToNotice({ ...byRef("39892"), noticetitle: "Obras_x000D_ \n" })!.title, "Obras");
assert.equal(idbToNotice({ ...byRef("39892"), noticeid: "ABC" }), null, "non-numeric ref");
assert.equal(
  idbToNotice({ ...byRef("39892"), projectname: "", projectnumber: "PE-L1167" })!.buyer_name,
  "IDB-financed project PE-L1167"
);

// Registry: IDB is connected for its borrowing countries, not listed as a placeholder.
const idb = SOURCES.find((s) => s.id === "IDB");
assert.ok(idb, "IDB listed");
assert.equal(idb.portal, "IDB");
assert.equal(idb.reason, undefined);
assert.equal(idb.kind, "development_bank");
assert.ok(sourcesForCountry("PE").some((s) => s.id === "IDB"));
assert.ok(!sourcesForCountry("FR").some((s) => s.id === "IDB"));
assert.equal(coverageLevel("PE"), "PARTIAL");

console.log("idb.check: ok");
