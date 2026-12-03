// Self-check for lots, quantities, places and eligibility read from official notices.
// Run from the repo root: npx tsx tests/items_extract.check.ts
// TED and BOAMP fixtures are real API responses; the SAM one follows the documented shape (no live key).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildTrustedImportPayload,
  fetchVerifiedPortalNotice,
  lookupProcedureUpdates,
  type LivePortalId,
} from "../apps/web/src/lib/livePortals";
import { boampItemFacts, TED_ITEM_FIELDS, tedItemFacts } from "../apps/web/src/lib/portalItems";

const load = (name: string) => JSON.parse(readFileSync(`tests/fixtures/portals/${name}.json`, "utf8"));
const originalFetch = globalThis.fetch;
const requested: string[] = [];

async function verified(portal: LivePortalId, ref: string, response: unknown) {
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    requested.push(`${String(url)} ${String(init?.body ?? "")}`);
    return new Response(JSON.stringify(response), { status: 200 });
  }) as typeof fetch;
  const notice = await fetchVerifiedPortalNotice(portal, ref);
  assert.ok(notice, `${portal} ${ref}`);
  return { notice, payload: buildTrustedImportPayload(notice) };
}

async function main() {
  // TED, four lots with aligned arrays: id, text, quantity, unit and CPV per lot.
  const four = await verified("TED_EU", "757569-2026", load("ted_lots_757569"));
  assert.match(requested.at(-1)!, /identifier-lot.*quantity-lot/);
  assert.equal(four.payload.items.length, 4);
  const raw = load("ted_lots_757569").notices[0];
  assert.deepEqual(
    four.payload.items.map((i) => [i.item_code, i.quantity, i.unit, i.cpv_code]),
    [0, 1, 2, 3].map((n) => [
      raw["identifier-lot"][n],
      raw["quantity-lot"][n],
      raw["quantity-unit-lot"][n],
      raw["main-classification-lot"][n],
    ])
  );
  assert.ok(four.payload.items[0].description.includes(raw["title-lot"].fra[0]));
  assert.ok(four.payload.delivery_place!.every((p) => p.country === "FR" && p.postal_code && p.city));

  // TED, one lot delivered to five towns.
  const towns = await verified("TED_EU", "757290-2026", load("ted_lots_757290"));
  assert.deepEqual(towns.payload.items.map((i) => [i.item_code, i.quantity, i.unit]), [["LOT-0002", "162573", "KGM"]]);
  assert.equal(towns.payload.delivery_place!.length, 5);
  assert.deepEqual(towns.payload.delivery_place![0], {
    country: "HU",
    city: "Budakeszi",
    postal_code: "2092",
    nuts: "HU120",
  });

  // TED selection criteria become eligibility clauses, word for word and unverified.
  const criteria = await verified("TED_EU", "775074-2026", load("ted_lots_775074"));
  const eligibility = criteria.payload.clauses.filter((c) => c.category === "ELIGIBILITY");
  assert.ok(eligibility.length >= 1);
  assert.ok(eligibility.every((c) => c.verification_status === "NEEDS_REVIEW"));
  assert.ok(eligibility[0].requirement_text.startsWith(eligibility[0].verbatim_quote));

  // Arrays that cannot be matched to their lots are not guessed.
  const uneven = tedItemFacts({
    "identifier-lot": ["LOT-0001", "LOT-0002", "LOT-0003"],
    "quantity-lot": ["5", "6", "7"],
    "quantity-unit-lot": ["C62"],
    "main-classification-lot": ["42122000", "42122000"],
  });
  assert.deepEqual(uneven.items.map((i) => [i.quantity, i.unit, i.cpv_code]), [
    ["5", null, null],
    ["6", null, null],
    ["7", null, null],
  ]);

  // BOAMP eForms: real lots; a quantity of 0 is a blank, not a quantity.
  const boamp = await verified("BOAMP_FR", "BOAMP-26-116373", load("boamp_lots"));
  assert.match(requested.at(-1)!, /donnees/);
  assert.equal(boamp.payload.items.length, 4);
  assert.deepEqual(boamp.payload.items.map((i) => i.quantity), [null, "1", "1", null]);
  assert.ok(boamp.payload.items.every((i) => i.unit === null && i.cpv_code === "39100000"));
  assert.match(boamp.payload.items[0].description, /^Lot 1 : Assises et Tables/);
  assert.deepEqual(boamp.payload.delivery_place![0], {
    country: "FR",
    city: "Moissy-Cramayel",
    postal_code: "77550",
    nuts: "FR102",
  });
  assert.deepEqual(boampItemFacts("not json"), { items: [], delivery_places: [], eligibility: [] });

  // SAM publishes no lots: a place and a set-aside only.
  process.env.SAM_GOV_API_KEY = "test-key";
  const sam = await verified("SAM_GOV", "W912-26-R-0009", {
    totalRecords: 1,
    opportunitiesData: [
      {
        noticeId: "abc",
        solicitationNumber: "W912-26-R-0009",
        title: "Pump repair",
        active: "Yes",
        placeOfPerformance: { city: { name: "Tulsa" }, state: { code: "OK" }, zip: "74103", country: { code: "USA" } },
        typeOfSetAsideDescription: "Total Small Business Set-Aside",
      },
    ],
  });
  assert.deepEqual(sam.payload.items, []);
  assert.deepEqual(sam.payload.delivery_place, [{ country: "US", city: "Tulsa", postal_code: "74103", nuts: null }]);
  assert.equal(sam.payload.clauses[0].requirement_text, "Set-aside: Total Small Business Set-Aside");

  // The refresh path carries items; TED's digest ignores the added fields, so applied notices stay applied.
  const lookup = load("ted_lots_757569").notices[0];
  const digestOf = async (notice: Record<string, unknown>) => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ notices: [notice] }))) as typeof fetch;
    const observed = await lookupProcedureUpdates("TED_EU", "757569-2026");
    assert.ok(observed);
    return observed;
  };
  const observed = await digestOf(lookup);
  assert.equal(observed.items?.length, 4);
  assert.ok(observed.delivery_place?.length);
  const without = Object.fromEntries(Object.entries(lookup).filter(([key]) => !TED_ITEM_FIELDS.includes(key)));
  assert.equal((await digestOf(without)).raw_sha256, observed.raw_sha256);

  globalThis.fetch = originalFetch;
  console.log("items_extract: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
