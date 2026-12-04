// SAM.gov quota handling (run: npx tsx tests/sam_quota.check.ts).
// The 429 body is the documented shape saved under fixtures/portals/sam_429.json, not a capture: no live key was used.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  clearSamPause,
  parseSamQuotaResetTime,
  samPauseEnd,
  samQuotaReason,
  searchAllLivePortals,
} from "../apps/web/src/lib/livePortals";

const body = readFileSync(new URL("./fixtures/portals/sam_429.json", import.meta.url), "utf-8");
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

async function main() {
  // Parsing: nextAccessTime, the "access after" text alone, and an unreadable body (falls back to the next 00:00 UTC).
  const now = new Date("2026-12-03T15:00:00Z");
  const reset = parseSamQuotaResetTime(body, now);
  assert.equal(reset.toISOString(), "2026-12-04T00:00:00.000Z");
  const textOnly = JSON.stringify({ description: "You can access after 2026-Dec-03 20:30:00+0000 UTC" });
  assert.equal(parseSamQuotaResetTime(textOnly, now).toISOString(), "2026-12-03T20:30:00.000Z");
  assert.equal(parseSamQuotaResetTime("<html>busy</html>", now).toISOString(), "2026-12-04T00:00:00.000Z");
  assert.equal(
    parseSamQuotaResetTime(JSON.stringify({ nextAccessTime: "2026-Dec-01 00:00:00+0000 UTC" }), now).toISOString(),
    "2026-12-04T00:00:00.000Z",
    "a time in the past is not trusted"
  );

  // Reason text.
  assert.equal(samQuotaReason(new Date("2026-12-04T00:00:00Z"), now), "SAM.gov daily limit reached; available again at 2026-12-04 00:00 UTC");
  assert.equal(samQuotaReason(new Date("2026-12-03T20:30:00Z"), now), "SAM.gov daily limit reached; available again at 20:30 UTC");

  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  let respond: () => Response = () => json({ totalRecords: 0, opportunitiesData: [] });
  globalThis.fetch = (async (input: string | URL) => {
    urls.push(String(input));
    return respond();
  }) as typeof fetch;
  const samCalls = () => urls.filter((u) => u.includes("api.sam.gov")).length;
  process.env.SAM_GOV_API_KEY = "test-key";

  try {
    // "All countries" never calls SAM.gov, and a country list without the US does not either.
    const all = await searchAllLivePortals({ q: "pump", country: "ALL" });
    assert.equal(all.sources.sam, "skipped");
    const region = await searchAllLivePortals({ q: "pump", countries: ["FR", "DE"] });
    assert.equal(region.sources.sam, "skipped");
    assert.equal(samCalls(), 0);

    // A 429: one call only, no retry, then SAM.gov is paused until the reset time.
    // The live search runs on the real clock, so its 429 names a reset far in the future.
    const futureBody = JSON.stringify({ ...JSON.parse(body), nextAccessTime: "2099-Jan-01 00:00:00+0000 UTC" });
    respond = () => new Response(futureBody, { status: 429 });
    const limited = await searchAllLivePortals({ q: "valve", country: "US" });
    assert.equal(samCalls(), 1);
    assert.equal(limited.sources.sam, "error");
    assert.match(limited.source_reasons?.sam ?? "", /^SAM\.gov daily limit reached; available again at /);
    assert.equal(limited.sam_available_at, "2099-01-01T00:00:00.000Z");
    assert.ok(samPauseEnd(), "pause is active");

    // While paused, nothing reaches SAM.gov, for a new search or a refresh.
    const paused = await searchAllLivePortals({ q: "motor", country: "US" });
    assert.equal(samCalls(), 1);
    assert.equal(paused.sources.sam, "error");
    assert.equal(paused.sam_available_at, "2099-01-01T00:00:00.000Z");

    // After the pause is lifted, calls resume.
    clearSamPause();
    respond = () => json({ totalRecords: 0, opportunitiesData: [] });
    const resumed = await searchAllLivePortals({ q: "gasket", country: "US" });
    assert.equal(samCalls(), 2);
    assert.equal(resumed.sources.sam, "ok");
    assert.equal(resumed.sam_available_at, undefined);

    // Results are kept for an hour: the same search again makes no new call.
    await searchAllLivePortals({ q: "gasket", country: "US" });
    assert.equal(samCalls(), 2);
  } finally {
    globalThis.fetch = originalFetch;
    clearSamPause();
  }
  console.log("sam quota check OK");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
