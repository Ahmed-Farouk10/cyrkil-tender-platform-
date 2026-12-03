// Self-check for official-API use and resilience in live search. Run from the repo root: npx tsx tests/live_portals_resilience.check.ts
import assert from "node:assert/strict";
import {
  buildTrustedImportPayload,
  fetchVerifiedPortalNotice,
  PortalUnavailableError,
  clearSamPause,
  searchAllLivePortals,
} from "../apps/web/src/lib/livePortals";

const NOTICE_ID = "0123456789abcdef0123456789abcdef";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const samBody = {
  totalRecords: 1,
  opportunitiesData: [
    {
      noticeId: NOTICE_ID,
      solicitationNumber: "W912-26-R-0001",
      title: "Pump Station Repair",
      fullParentPathName: "DEPT OF DEFENSE.DEPT OF THE ARMY",
      postedDate: "2026-11-20",
      responseDeadLine: "2027-01-15T17:00:00-05:00",
      naicsCode: "237110",
      uiLink: `https://sam.gov/opp/${NOTICE_ID}/view`,
      active: "Yes",
      placeOfPerformance: { country: { code: "DEU" } },
    },
  ],
};

const calls: { url: URL; init: RequestInit }[] = [];
let respond: () => Response = () => json(samBody);
const lastCall = () => calls[calls.length - 1];

async function main() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    calls.push({ url: new URL(String(input)), init });
    return respond();
  }) as typeof fetch;

  try {
    // 1. No key: SAM.gov is never called and is reported unavailable. country=US queries SAM.gov only.
    delete process.env.SAM_GOV_API_KEY;
    const noKey = await searchAllLivePortals({ q: "pump", country: "US" });
    assert.equal(calls.length, 0);
    assert.equal(noKey.sources.sam, "error");
    assert.equal(noKey.source_reasons?.sam, "SAM_GOV_API_KEY not configured");
    assert.deepEqual(noKey.items, []);
    await assert.rejects(
      () => fetchVerifiedPortalNotice("SAM_GOV", "W912-26-R-0001"),
      PortalUnavailableError
    );
    assert.equal(calls.length, 0);

    // 2. With a key: official v2 URL, key, 90-day range, field mapping.
    process.env.SAM_GOV_API_KEY = "test-key";
    const found = await searchAllLivePortals({ q: "pump", country: "US" });
    assert.equal(calls.length, 1);
    const { url, init } = lastCall();
    assert.equal(url.origin + url.pathname, "https://api.sam.gov/opportunities/v2/search");
    assert.equal(url.searchParams.get("api_key"), "test-key");
    assert.equal(url.searchParams.get("title"), "pump");
    const from = url.searchParams.get("postedFrom")!;
    const to = url.searchParams.get("postedTo")!;
    assert.match(from, /^\d{2}\/\d{2}\/\d{4}$/);
    assert.match(to, /^\d{2}\/\d{2}\/\d{4}$/);
    assert.equal(Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000), 90);
    assert.ok(Number(url.searchParams.get("limit")) > 0);
    assert.equal(new Headers(init.headers).get("User-Agent"), null);
    assert.ok(init.signal, "every portal fetch has a timeout");
    assert.equal(found.sources.sam, "ok");
    assert.equal(found.source_reasons, undefined);
    const item = found.items[0];
    assert.equal(item.external_ref, "W912-26-R-0001");
    assert.equal(item.title, "Pump Station Repair");
    assert.equal(item.buyer_name, "DEPT OF DEFENSE.DEPT OF THE ARMY");
    assert.equal(item.country, "DE");
    assert.deepEqual(item.cpv_codes, ["NAICS 237110"]);
    assert.equal(item.published_on, "2026-11-20");
    assert.equal(item.official_url, `https://sam.gov/opp/${NOTICE_ID}/view`);
    const payload = buildTrustedImportPayload(item);
    assert.equal(payload.closing_at_utc, "2027-01-15T22:00:00.000Z");
    assert.equal(payload.timezone_published, true);

    // 3. A second identical search within 60 s is served from the cache.
    const again = await searchAllLivePortals({ q: "PUMP", country: "US" });
    assert.equal(calls.length, 1);
    assert.deepEqual(again.items, found.items);
    assert.equal(again.checked_at_utc, found.checked_at_utc);

    // 4. Verification goes to the official API, by solicitation number or noticeId.
    const bySolnum = await fetchVerifiedPortalNotice("SAM_GOV", "W912-26-R-0001");
    assert.equal(bySolnum?.title, "Pump Station Repair");
    assert.equal(lastCall().url.searchParams.get("solnum"), "W912-26-R-0001");
    respond = () =>
      json({
        totalRecords: 1,
        opportunitiesData: [{ noticeId: NOTICE_ID, responseDeadLine: "2027-01-15" }],
      });
    const byId = await fetchVerifiedPortalNotice("SAM_GOV", NOTICE_ID);
    assert.equal(lastCall().url.searchParams.get("noticeid"), NOTICE_ID);
    assert.equal(byId?.country, "US");
    assert.equal(buildTrustedImportPayload(byId!).closing_time_published, false);
    assert.equal(buildTrustedImportPayload(byId!).timezone_published, false);

    // 5. 503 then 200: exactly one retry, then success.
    calls.length = 0;
    respond = () => (calls.length === 1 ? json({}, 503) : json(samBody));
    const retried = await searchAllLivePortals({ q: "valve", country: "US" });
    assert.equal(calls.length, 2);
    assert.equal(retried.sources.sam, "ok");

    // 6. A network error retries once; a 429 or other 4xx does not, and failures are not cached.
    const failures: [() => Response, number][] = [
      [
        () => {
          throw new TypeError("fetch failed");
        },
        2,
      ],
      [() => json({}, 429), 1], // SAM.gov never retries a 429
      [() => json({}, 401), 1],
    ];
    for (const [fail, expected] of failures) {
      calls.length = 0;
      clearSamPause();
      respond = fail;
      const failed = await searchAllLivePortals({ q: "motor", country: "US" });
      assert.equal(calls.length, expected);
      assert.equal(failed.sources.sam, "error");
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log("live portals resilience check OK");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
