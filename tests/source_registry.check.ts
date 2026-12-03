// Source registry integrity and the coverage rule (run: npx tsx tests/source_registry.check.ts).
import assert from "node:assert/strict";
import { SOURCE_PORTALS } from "../apps/web/src/components/tender/lifecycle";
import { LIVE_PORTAL_IDS, LIVE_PORTAL_REF_PATTERNS } from "../apps/web/src/lib/livePortals";
import { COUNTRY_CODES, REASONS, SOURCES, coverageLevel, sourcesForCountry } from "../apps/web/src/lib/sourceRegistry";

// Every connected portal is listed once, with a fetcher, a ref pattern and a search slot; nothing else claims a portal.
for (const id of LIVE_PORTAL_IDS) {
  assert.equal(SOURCES.filter((s) => s.portal === id).length, 1, `${id} listed once`);
  assert.ok(LIVE_PORTAL_REF_PATTERNS[id], `${id} has a ref pattern`);
  assert.ok(Object.values(SOURCE_PORTALS).includes(id as never), `${id} has a search slot`);
}
assert.ok(SOURCES.every((s) => !s.portal || LIVE_PORTAL_IDS.includes(s.portal)));
// A source is either connected or says why not.
assert.ok(SOURCES.every((s) => Boolean(s.portal) !== Boolean(s.reason) && (!s.reason || REASONS[s.reason])), "connected xor reason");
assert.equal(new Set(SOURCES.map((s) => s.id)).size, SOURCES.length, "unique ids");
assert.equal(new Set(COUNTRY_CODES).size, COUNTRY_CODES.length, "unique countries");
assert.ok(COUNTRY_CODES.length >= 240 && COUNTRY_CODES.every((c) => /^[A-Z]{2}$/.test(c)));

// Coverage rule.
assert.equal(coverageLevel("FR"), "NATIONAL"); // BOAMP
assert.equal(coverageLevel("US"), "NATIONAL"); // SAM.gov
assert.equal(coverageLevel("GB"), "NATIONAL"); // Contracts Finder
assert.equal(coverageLevel("UA"), "NATIONAL"); // Prozorro
assert.equal(coverageLevel("CO"), "NATIONAL"); // SECOP II
assert.equal(coverageLevel("PY"), "NATIONAL"); // DNCP
assert.equal(coverageLevel("CA"), "NATIONAL"); // CanadaBuys
assert.equal(coverageLevel("DE"), "PARTIAL"); // TED only
assert.equal(coverageLevel("KE"), "PARTIAL"); // World Bank only
assert.equal(coverageLevel("JP"), "NONE"); // high income, no portal
assert.equal(coverageLevel("SA"), "NONE"); // Etimad and Aramco need a supplier login

// Saudi Arabia lists its portal and national companies as not connected, with reasons.
const sa = sourcesForCountry("SA");
assert.ok(sa.some((s) => s.id === "ETIMAD" && s.reason === "supplier_login"));
assert.ok(sa.some((s) => s.kind === "state_company"));
assert.ok(sa.some((s) => s.id === "UNGM") && !sa.some((s) => s.id === "WORLD_BANK"));

console.log("source_registry.check: ok");
