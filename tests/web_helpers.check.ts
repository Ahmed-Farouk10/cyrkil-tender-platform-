// Self-check for web portal and login helpers. Run from the repo root: npx tsx tests/web_helpers.check.ts
import assert from "node:assert/strict";
import { codeLabel } from "../apps/web/src/lib/labels";
import { appHref, parseLocation } from "../apps/web/src/lib/navigation";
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
// URL state: unknown values fall back to the defaults.
const ID = "33333333-3333-4333-8333-333333333301";
assert.deepEqual(parseLocation(null, null), { view: "tenders", tenderId: null });
assert.deepEqual(parseLocation(null, ID), { view: "workspace", tenderId: ID });
assert.deepEqual(parseLocation("bogus", "nope"), { view: "tenders", tenderId: null });
assert.equal(appHref("search", ID), `/?view=search&tender=${ID}`);
assert.equal(
  appHref("search", null, { query: "water pumps & IE4", country: "FR" }),
  "/?view=search&q=water+pumps+%26+IE4&country=FR"
);
assert.equal(appHref("search", null, { query: "solar", country: "ALL" }), "/?view=search&q=solar");

assert.equal(codeLabel("CONDITIONAL_GO", "en"), "Go, with conditions");
assert.equal(codeLabel("DEADLINE_REMINDER_V2", "en"), "Deadline reminder");
assert.equal(codeLabel("DEADLINE_REMINDER_ENQUIRY_V2", "fr"), "Rappel de date limite");
assert.equal(codeLabel("REMINDERS_UPDATED", "en"), "Reminders changed");
assert.equal(codeLabel("SOMETHING_NEW", "fr"), "SOMETHING_NEW");

console.log("web helpers OK");
