// Self-check for saved-search queries and the payload sent to core-api. Run from the repo root: npx tsx tests/saved_searches.check.ts
import assert from "node:assert/strict";
import { buildSavedSearchQuery, toMatchedNoticePayload } from "../apps/web/src/lib/savedSearches";
import type { LivePortalNotice } from "../apps/web/src/lib/types";

assert.deepEqual(buildSavedSearchQuery("  pumps ", "FR", "energy"), { q: "pumps", countries: ["FR"], sector: "energy" });
assert.deepEqual(buildSavedSearchQuery("pumps", "ALL", ""), { q: "pumps", countries: [], sector: null });
assert.deepEqual(buildSavedSearchQuery("pumps", "", ""), { q: "pumps", countries: [], sector: null });

const notice = {
  id: "n1",
  portal: "TED_EU",
  external_ref: "x".repeat(250),
  title: "t".repeat(600),
  buyer_name: "Buyer",
  country: "FR",
  cpv_codes: [],
  published_on: null,
  deadline: null,
  official_url: "https://example.org",
} as LivePortalNotice;
const payload = toMatchedNoticePayload(notice);
assert.equal(payload.external_ref.length, 200);
assert.equal(payload.title.length, 500);
assert.equal(payload.deadline, null);
assert.equal(payload.portal, "TED_EU");

console.log("saved_searches.check.ts: ok");
