// Self-check for the sector / region / buyer filters of live search. Run from the repo root: npx tsx tests/live_filters.check.ts
import assert from "node:assert/strict";
import { comtradeCode } from "../apps/web/src/lib/comtrade";
import { searchAllLivePortals } from "../apps/web/src/lib/livePortals";
import { REGIONS } from "../apps/web/src/lib/regions";

const calls: { url: URL; body: string }[] = [];
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const wbNotice = (id: string, text: string, buyer: string) => ({
  id,
  bid_description: text,
  project_ctry_name: "Egypt, Arab Republic of",
  contact_organization: buyer,
});

async function main() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, body: String(init.body ?? "") });
    if (url.hostname === "search.worldbank.org") {
      return json({
        procnotices: [
          wbNotice("OP1", "Supply of fertilizer", "Ministry of  Agriculture"),
          wbNotice("OP2", "Road works", "Ministry of Roads"),
        ],
      });
    }
    if (url.hostname === "api.ted.europa.eu") return json({ notices: [] });
    return json({ results: [] });
  }) as typeof fetch;

  try {
    const africa = await searchAllLivePortals({ q: "all", countries: REGIONS.AFRICA.countries, sector: "fertilisers", limit: 20 });
    // A region with no EU or US country asks the World Bank only, with the country list and the sector's keyword.
    assert.deepEqual([...new Set(calls.map((c) => c.url.hostname))], ["search.worldbank.org"]);
    assert.equal(calls[0].url.searchParams.get("qterm"), "fertilizer");
    assert.equal(calls[0].url.searchParams.get("project_ctry_code"), REGIONS.AFRICA.countries.join("^"));
    assert.deepEqual(
      africa.items.map((n) => [n.id, n.country]),
      [["wb-OP1", "EG"]]
    );

    assert.equal(africa.total_worldbank, 1); // filtered here, so only the matches are counted

    calls.length = 0;
    const buyer = await searchAllLivePortals({ q: "all", country: "KE", buyer: "ministry of agri", limit: 20 });
    assert.deepEqual(
      buyer.items.map((n) => n.id),
      ["wb-OP1"]
    );

    calls.length = 0;
    await searchAllLivePortals({ q: "all", countries: ["FR", "DE"], sector: "fertilisers" });
    const ted = JSON.parse(calls.find((c) => c.url.hostname === "api.ted.europa.eu")!.body).query as string;
    assert.match(ted, /\(classification-cpv = 2441\* OR .*classification-cpv = 2444\*\)/);
    assert.match(ted, /buyer-country IN \(FRA DEU\)/);
    const boamp = calls.find((c) => c.url.hostname.startsWith("boamp"))!;
    assert.equal(boamp.url.searchParams.get("where"), 'search(objet,"engrais")');
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(comtradeCode("8413.70"), "841370");
  assert.equal(comtradeCode("841"), "84");
  assert.equal(comtradeCode("31"), "31");
  assert.equal(comtradeCode("8413701000"), "841370");
  assert.equal(comtradeCode("pump"), null);
  console.log("live filters OK");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
