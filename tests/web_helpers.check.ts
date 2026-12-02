// Self-check for web portal and login helpers. Run from the repo root: npx tsx tests/web_helpers.check.ts
import assert from "node:assert/strict";
import { countryToIso2, iso3ToIso2, parseDeadline } from "../apps/web/src/lib/portalNormalize";
import { safeNextPath } from "../apps/web/src/lib/safeNext";

// Date only: time and zone stay unpublished.
assert.deepEqual(parseDeadline("2027-01-15"), {
  closingAtUtc: "2027-01-15T23:59:59Z",
  closingTimePublished: false,
  timezonePublished: false,
});
assert.equal(parseDeadline("2027-01-15+01:00").closingTimePublished, false);
// Local time without a zone (World Bank): digits kept, zone unpublished, independent of server TZ.
assert.deepEqual(parseDeadline("2027-01-15T12:00:00"), {
  closingAtUtc: "2027-01-15T12:00:00.000Z",
  closingTimePublished: true,
  timezonePublished: false,
});
assert.deepEqual(parseDeadline("2027-01-15T12:00:00+01:00"), {
  closingAtUtc: "2027-01-15T11:00:00.000Z",
  closingTimePublished: true,
  timezonePublished: true,
});
assert.equal(parseDeadline(null).closingAtUtc, null);
assert.equal(parseDeadline("see notice").closingAtUtc, null);

assert.equal(iso3ToIso2("EST"), "EE");
assert.equal(iso3ToIso2("SVK"), "SK");
assert.equal(iso3ToIso2("ZZZ"), null);
assert.equal(countryToIso2("eg"), "EG");
assert.equal(countryToIso2("Estonia"), null);
assert.equal(countryToIso2("INTL"), null);

assert.equal(safeNextPath("/tenders?x=1"), "/tenders?x=1");
for (const bad of [null, "", "https://evil.example", "//evil.example", "/\\evil.example", "/a//b", "/\t/evil.example"]) {
  assert.equal(safeNextPath(bad), "/", String(bad));
}
console.log("web helpers OK");
