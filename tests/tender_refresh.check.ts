// Self-check: official notice fixtures -> observed facts. Run from the repo root: npx tsx tests/tender_refresh.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lookupProcedureUpdates, type LivePortalId, type ObservedNotice } from "../apps/web/src/lib/livePortals";

interface Fixture {
  ref: string;
  responses: unknown[];
}

const load = (name: string): Fixture =>
  JSON.parse(readFileSync(join(process.cwd(), "tests", "fixtures", "portals", `${name}.json`), "utf-8"));

const calls: { url: URL; body: Record<string, unknown> | null }[] = [];
let queue: unknown[] = [];

async function lookup(portal: LivePortalId, ref: string, responses: unknown[]) {
  calls.length = 0;
  queue = [...responses];
  return lookupProcedureUpdates(portal, ref);
}

async function check(portal: LivePortalId, name: string, expected: Partial<ObservedNotice>): Promise<void> {
  const fixture = load(name);
  const observed = await lookup(portal, fixture.ref, fixture.responses);
  assert.ok(observed, name);
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(observed[key as keyof ObservedNotice], value, `${name}.${key}`);
  }
  assert.match(observed.raw_sha256, /^[0-9a-f]{64}$/, name);
  assert.match(observed.official_url, /^https:\/\//, name);
  const again = await lookup(portal, fixture.ref, fixture.responses);
  assert.equal(again?.raw_sha256, observed.raw_sha256, `${name}: hash is stable`);
}

const dateOnly = (d: string) => ({
  closing_at_utc: `${d}T23:59:59Z`,
  closing_time_published: false,
  timezone_published: false,
});
const noDeadline = { closing_at_utc: null, closing_time_published: false, timezone_published: false };

async function main() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    calls.push({ url: new URL(String(input)), body: init.body ? JSON.parse(String(init.body)) : null });
    assert.ok(queue.length, `unexpected extra request to ${new URL(String(input)).pathname}`);
    return new Response(JSON.stringify(queue.shift()), { status: 200 });
  }) as typeof fetch;

  try {
    // TED (live captures)
    await check("TED_EU", "ted_extension", {
      notice_kind: "CORRIGENDUM",
      source_notice_ref: "839672-2026",
      ...dateOnly("2027-01-14"),
    });
    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.equal(call.body?.scope, "ALL");
      assert.doesNotMatch(String(call.body?.query), /PD\s*>=/, "a procedure lookup has no date cutoff");
    }
    assert.match(String(calls[1].body?.query), /^procedure-identifier = [0-9a-f-]{36} /);
    await check("TED_EU", "ted_corrigendum", {
      notice_kind: "CORRIGENDUM",
      source_notice_ref: "839595-2026",
      ...dateOnly("2026-12-17"),
    });
    await check("TED_EU", "ted_cancel", { notice_kind: "CANCELLED", source_notice_ref: "839625-2026" });
    await check("TED_EU", "ted_award", {
      notice_kind: "AWARDED",
      source_notice_ref: "839466-2026",
      award: {
        winner_name: "Driventic sp. z o.o.",
        amount: "1599670",
        currency: "PLN",
        award_date: "2026-11-04",
        notice_ref: "839466-2026",
      },
    });
    // A result notice that closes every lot without a winner is neither an award nor a cancellation.
    await check("TED_EU", "ted_no_winner", { notice_kind: "ARCHIVED", source_notice_ref: "839405-2026" });
    // The imported notice being the newest one is not an update, even if it is itself a change notice.
    const ext = load("ted_extension");
    const own = await lookup("TED_EU", "839672-2026", [ext.responses[1], ext.responses[1]]);
    assert.equal(own?.notice_kind, "INITIAL");
    assert.equal(await lookup("TED_EU", "1-2026", [{ notices: [] }]), null);

    // BOAMP (live captures)
    await check("BOAMP_FR", "boamp_extension", {
      notice_kind: "CORRIGENDUM",
      source_notice_ref: "26-117083",
      closing_at_utc: "2027-01-08T12:00:00.000Z",
      closing_time_published: true,
      timezone_published: false,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url.searchParams.get("where"), 'idweb="26-107584" or annonce_lie="26-107584"');
    // Free-text rectificatif: the new deadline is not structured, so it is left unchanged.
    await check("BOAMP_FR", "boamp_corrigendum", {
      notice_kind: "CORRIGENDUM",
      source_notice_ref: "26-117115",
      ...noDeadline,
    });
    await check("BOAMP_FR", "boamp_cancel", { notice_kind: "CANCELLED", source_notice_ref: "26-117106" });
    await check("BOAMP_FR", "boamp_award", {
      notice_kind: "AWARDED",
      source_notice_ref: "26-116461",
      award: { winner_name: "MANERGY", amount: null, currency: null, award_date: null, notice_ref: "26-116461" },
    });
    const boamp = load("boamp_cancel").responses[0] as { results: { nature: string }[] };
    const onlyOriginal = { results: boamp.results.filter((r) => r.nature === "APPEL_OFFRE") };
    const initial = await lookup("BOAMP_FR", "BOAMP-26-106579", [onlyOriginal]);
    assert.equal(initial?.notice_kind, "INITIAL");
    assert.equal(initial?.closing_at_utc, "2026-12-03T12:00:00.000Z");
    assert.equal(await lookup("BOAMP_FR", "BOAMP-26-000000", [{ results: [] }]), null);

    // World Bank (live captures)
    await check("WORLD_BANK", "worldbank_extension", {
      notice_kind: "INITIAL",
      source_notice_ref: "OP00482002",
      closing_at_utc: "2026-11-17T13:00:00.000Z",
      closing_time_published: true,
      timezone_published: false,
    });
    await check("WORLD_BANK", "worldbank_award", {
      notice_kind: "AWARDED",
      source_notice_ref: "OP00484894",
      award: { winner_name: null, amount: null, currency: null, award_date: null, notice_ref: "OP00484894" },
    });
    // The same bid reference under two projects is ambiguous: report nothing.
    const wb = load("worldbank_award").responses[0] as { procnotices: Record<string, string>[] };
    const twoProjects = { procnotices: [wb.procnotices[0], { ...wb.procnotices[1], project_id: "P000000" }] };
    assert.equal(await lookup("WORLD_BANK", "SO-NEC-528742-CS-CQS", [twoProjects]), null);
    // A notice id resolves to its project and bid reference first.
    const viaId = await lookup("WORLD_BANK", "OP00422555", [{ procnotices: [wb.procnotices[1]] }, wb]);
    assert.equal(viaId?.source_notice_ref, "OP00484894");
    assert.equal(calls[0].url.searchParams.get("id"), "OP00422555");

    // SAM.gov (documented shape, not captured)
    process.env.SAM_GOV_API_KEY = "test-key";
    await check("SAM_GOV", "sam_extension", {
      notice_kind: "INITIAL",
      closing_at_utc: "2027-02-15T22:00:00.000Z",
      closing_time_published: true,
      timezone_published: true,
    });
    const params = calls[0].url.searchParams;
    assert.equal(params.get("solnum"), "W912-26-R-0001");
    const days = (Date.parse(params.get("postedTo")!) - Date.parse(params.get("postedFrom")!)) / 86_400_000;
    assert.ok(days >= 360 && days <= 365, `widest window the API allows, got ${days}`);
    await check("SAM_GOV", "sam_award", {
      notice_kind: "AWARDED",
      source_notice_ref: "fedcba9876543210fedcba9876543210",
      award: {
        winner_name: "Example Contractor Inc.",
        amount: "800620.00",
        currency: null,
        award_date: "2026-11-28",
        notice_ref: "fedcba9876543210fedcba9876543210",
      },
    });
    await check("SAM_GOV", "sam_archived", { notice_kind: "ARCHIVED" });
    assert.equal(await lookup("SAM_GOV", "NOPE-1", [{ totalRecords: 0, opportunitiesData: [] }]), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log("tender_refresh: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
