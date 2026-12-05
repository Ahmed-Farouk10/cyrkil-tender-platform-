// Self-check that live search hides award and expired notices and keeps open ones.
// Run from the repo root: npx tsx tests/live_search_lifecycle.check.ts
// Records come from the saved portal fixtures; the open and expired dates are set relative to today, and no live call is made.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { searchAllLivePortals } from "../apps/web/src/lib/livePortals";

type Rec = Record<string, any>;
const fixture = (name: string): { responses: Rec[] } =>
  JSON.parse(readFileSync(new URL(`./fixtures/portals/${name}`, import.meta.url), "utf-8"));
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const future = isoDay(Date.now() + 30 * DAY);
const past = isoDay(Date.now() - 30 * DAY);
const HEX_OPEN = "0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f";
const HEX_EXPIRED = "e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0";

// TED: the fixture's open (cn) and award (can) notices, plus an open and an expired copy.
const tedNotices = fixture("ted_award.json").responses.flatMap((r) => r.notices ?? []) as Rec[];
const tedCn = tedNotices.find((n) => n["notice-type"] === "cn-standard")!;
const tedAward = tedNotices.find((n) => n["notice-type"] === "can-standard")!;
const tedOpen = { ...tedCn, "publication-number": "900001-2026", "deadline-receipt-tender-date-lot": [`${future}+01:00`] };
const tedExpired = { ...tedCn, "publication-number": "900002-2026", "deadline-receipt-tender-date-lot": [`${past}+01:00`] };

// BOAMP: the fixture's attribution (award) notice and an appel d'offre; the fixture's own deadline is in the past.
const boamp = fixture("boamp_award.json").responses[0].results as Rec[];
const boampAward = boamp.find((r) => r.nature === "ATTRIBUTION")!;
const boampExpired = boamp.find((r) => r.idweb === "26-40727")!;
const boampOpen = { ...boampExpired, idweb: "26-900001", datelimitereponse: `${future}T16:00:00+00:00` };

// World Bank: the fixture's contract award and an expression of interest with a 2026-02-12 deadline (past).
const wb = fixture("worldbank_award.json").responses[0].procnotices as Rec[];
const wbAward = wb.find((n) => n.notice_type === "Contract Award")!;
const wbExpired = wb.find((n) => n.notice_type === "Request for Expression of Interest")!;
const wbOpen = { ...wbExpired, id: "OP900001", submission_deadline_date: `${future}T00:00:00Z`, submission_deadline_time: "10:00" };

// SAM.gov: the fixture's solicitation (type Solicitation) and award (type Award Notice), plus open and expired copies.
const sam = fixture("sam_award.json").responses[0].opportunitiesData as Rec[];
const samSolicitation = sam.find((r) => r.type === "Solicitation")!;
const samAward = sam.find((r) => r.type === "Award Notice")!;
const samOpen = { ...samSolicitation, noticeId: HEX_OPEN, responseDeadLine: `${future}T17:00:00-05:00` };
const samExpired = { ...samSolicitation, noticeId: HEX_EXPIRED, responseDeadLine: `${past}T17:00:00-05:00` };

const hosts: Record<string, unknown> = {
  "api.ted.europa.eu": { totalNoticeCount: 3, notices: [tedOpen, tedAward, tedExpired] },
  "boamp-datadila.opendatasoft.com": { total_count: 3, results: [boampOpen, boampAward, boampExpired] },
  "search.worldbank.org": { total: 3, procnotices: [wbOpen, wbAward, wbExpired] },
  "api.sam.gov": { totalRecords: 3, opportunitiesData: [samOpen, samAward, samExpired] },
};

async function main() {
  // Test value only, so the SAM.gov adapter is configured; the request is answered by the mock above.
  process.env.SAM_GOV_API_KEY = "test-key";
  const originalFetch = globalThis.fetch;
  const hostsCalled: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    hostsCalled.push(url.hostname);
    return json(hosts[url.hostname] ?? { results: [] });
  }) as typeof fetch;

  try {
    const global = await searchAllLivePortals({ q: "all", limit: 20 });
    assert.ok(hostsCalled.includes("api.ted.europa.eu") && hostsCalled.includes("search.worldbank.org"));
    const shown = global.items.map((n) => n.id);

    // Open notices stay in the results.
    assert.ok(shown.includes("ted-900001-2026"), "open TED notice is shown");
    assert.ok(shown.includes("boamp-26-900001"), "open BOAMP notice is shown");
    assert.ok(shown.includes("wb-OP900001"), "open World Bank notice is shown");

    // Award notices and expired notices are hidden.
    assert.ok(!shown.includes(`ted-${tedAward["publication-number"]}`), "TED contract award is hidden");
    assert.ok(!shown.includes("ted-900002-2026"), "expired TED notice is hidden");
    assert.ok(!shown.includes(`boamp-${boampAward.idweb}`), "BOAMP attribution is hidden");
    assert.ok(!shown.includes(`boamp-${boampExpired.idweb}`), "expired BOAMP notice is hidden");
    assert.ok(!shown.includes(`wb-${wbAward.id}`), "World Bank contract award is hidden");
    assert.ok(!shown.includes(`wb-${wbExpired.id}`), "expired World Bank notice is hidden");

    // SAM.gov is asked only for US searches.
    hostsCalled.length = 0;
    const us = await searchAllLivePortals({ q: "all", country: "US", limit: 20 });
    assert.ok(hostsCalled.includes("api.sam.gov"));
    const samShown = us.items.map((n) => n.id);
    assert.deepEqual(samShown, [`sam-${HEX_OPEN}`], "only the open SAM.gov solicitation is shown");
    assert.ok(!samShown.includes(`sam-${samAward.noticeId}`), "SAM.gov award notice is hidden");
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log("live search lifecycle OK");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
