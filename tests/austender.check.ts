// Parses a saved real AusTender OCDS response into award items (run: npx tsx tests/austender.check.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapAusTenderReleases } from "../apps/web/src/lib/portals/austender";

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/portals/austender_contracts.json", import.meta.url), "utf-8")
) as { releases: Array<Record<string, any>> };
const releases = fixture.releases;

const items = mapAusTenderReleases(releases as never, "all", 5);
assert.equal(items.length, 5);
items.forEach((item, i) => {
  const r = releases[i];
  const contract = r.contracts[0];
  assert.equal(item.portal, "AUSTENDER_AU");
  assert.equal(item.country, "AU");
  assert.ok(item.notice_ref.length > 0);
  assert.equal(item.notice_ref, contract.id);
  assert.equal(item.title, contract.description);
  assert.equal(item.buyer_name, r.parties.find((p: any) => p.roles.includes("procuringEntity")).name);
  assert.equal(item.awarded_value, contract.value.amount, "amount text kept exactly as published");
  assert.equal(item.currency, "AUD");
  assert.equal(item.published_on, contract.dateSigned.slice(0, 10));
  assert.equal(item.winner_name, r.awards[0].suppliers.map((s: any) => s.name).join("; "));
  assert.match(item.official_url, /^https:\/\/www\.tenders\.gov\.au\//);
});

// Missing suppliers give a null winner, not an empty string.
const blankAwards = structuredClone(releases);
blankAwards[0].awards = [];
assert.equal(mapAusTenderReleases(blankAwards as never, "all", 5)[0].winner_name, null);

// Several suppliers are joined with "; ", and a missing value stays null.
const joined = structuredClone(releases);
joined[1].awards[0].suppliers.push({ name: "Second Supplier Pty Ltd" });
delete joined[2].contracts[0].value;
const mapped = mapAusTenderReleases(joined as never, "all", 5);
assert.equal(mapped[1].winner_name, `${releases[1].awards[0].suppliers[0].name}; Second Supplier Pty Ltd`);
assert.equal(mapped[2].awarded_value, null);

// Keyword filters the description locally; the limit applies after filtering.
const legal = mapAusTenderReleases(releases as never, "legal", 5);
assert.ok(legal.length >= 1 && legal.every((i) => i.title.toLowerCase().includes("legal")));
assert.equal(mapAusTenderReleases(releases as never, "all", 1).length, 1);

// A release without a contract id has no notice reference and is skipped.
const noCn = structuredClone(releases);
delete noCn[0].contracts[0].id;
assert.equal(mapAusTenderReleases(noCn as never, "all", 5).length, 4);

console.log("austender.check.ts: ok");
