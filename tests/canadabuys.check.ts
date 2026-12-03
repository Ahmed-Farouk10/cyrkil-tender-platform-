// Canada CanadaBuys: CSV parser, fixture rows and registry entry (run: npx tsx tests/canadabuys.check.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LIVE_PORTAL_REF_PATTERNS } from "../apps/web/src/lib/livePortals";
import { canadaBuysToNotice, parseCsv } from "../apps/web/src/lib/portals/canadabuys";
import { SOURCES, coverageLevel } from "../apps/web/src/lib/sourceRegistry";

// CSV parser: quoted comma, doubled quote, embedded newline, CRLF, BOM.
assert.deepEqual(parseCsv('a,"b,c","say ""hi""","line1\nline2"\r\nx,,y\n'), [
  ["a", "b,c", 'say "hi"', "line1\nline2"],
  ["x", "", "y"],
]);
assert.deepEqual(parseCsv(String.fromCharCode(0xfeff) + "id,title\n")[0], ["id", "title"]);

// Fixture: six real open notices, saved from the official CSV.
const text = readFileSync(new URL("./fixtures/portals/canadabuys_open.csv", import.meta.url), "utf-8");
const [header, ...body] = parseCsv(text);
const rows = body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
assert.equal(rows.length, 6);

const notices = rows.map((r) => canadaBuysToNotice(r)!);
for (const n of notices) {
  assert.equal(n.portal, "CANADABUYS_CA");
  assert.equal(n.country, "CA");
  assert.ok(LIVE_PORTAL_REF_PATTERNS.CANADABUYS_CA.test(n.external_ref), n.external_ref);
  assert.ok(n.title.length > 0 && n.buyer_name.length > 0);
  assert.ok(n.official_url.startsWith("https://"));
}
// The closing date is kept as published, with no offset added.
assert.equal(notices[0].deadline, "2026-12-10T14:00:00");
// A row with no publication date has no published_on.
assert.equal(notices.find((n) => n.external_ref === "SSC-26-00035648:T")?.published_on, null);
assert.equal(notices.find((n) => n.external_ref === "SSC-25-00031252:T")?.published_on, "2025-08-25");

// Empty closing date (none in the file today) gives a null deadline, never another date.
const blank = canadaBuysToNotice({ ...rows[0], "tenderClosingDate-appelOffresDateCloture": "" });
assert.equal(blank?.deadline, null);

// Registry: CanadaBuys is connected and gives national coverage for Canada.
const ca = SOURCES.find((s) => s.id === "CANADABUYS_CA");
assert.ok(ca, "CANADABUYS_CA listed");
assert.equal(ca.portal, "CANADABUYS_CA");
assert.equal(ca.reason, undefined);
assert.equal(coverageLevel("CA"), "NATIONAL");

console.log("canadabuys.check: ok");
