// Self-check for tender screen rules. Run from the repo root: npx tsx tests/tender_screens.check.ts
import assert from "node:assert/strict";
import { calendarDay, pipelineSteps, portalSearchUrl, relativeDay, relativeTime } from "../apps/web/src/components/tender/lifecycle";
import type { BidReadinessResponse } from "../apps/web/src/lib/types";

const now = new Date("2026-12-03T22:30:00Z");

assert.equal(relativeDay("2026-12-18T11:00:00Z", "en", "UTC", now), "in 15 days");
assert.equal(relativeDay("2026-12-02T11:00:00Z", "en", "UTC", now), "yesterday");
// The calendar day is the buyer's: 22:30 UTC is already 4 December in Cairo.
assert.equal(relativeDay("2026-12-04T10:00:00Z", "en", "Africa/Cairo", now), "today");
assert.equal(relativeDay("2026-12-04T10:00:00Z", "en", "Not/AZone", now), "tomorrow");
assert.equal(relativeDay("garbage", "en", "UTC", now), "");
assert.equal(relativeDay(calendarDay("2026-12-04+01:00"), "en", "UTC", now), "tomorrow");
assert.equal(calendarDay("2026-12-04T10:00:00+01:00"), "2026-12-04T10:00:00+01:00");

assert.equal(relativeTime("2026-12-03T22:30:20Z", "en", now), "just now");
assert.equal(relativeTime("2026-12-03T22:00:00Z", "en", now), "30 minutes ago");
assert.equal(relativeTime("2026-12-03T19:30:00Z", "en", now), "3 hours ago");
assert.equal(relativeTime("2026-12-01T22:30:00Z", "fr", now), "avant-hier");

assert.equal(
  portalSearchUrl("worldbank", "water pumps"),
  "https://projects.worldbank.org/en/projects-operations/procurement?qterm=water+pumps"
);
assert.equal(portalSearchUrl("ted", "all"), "https://ted.europa.eu/en/search/result?search-scope=ACTIVE");
assert.ok(!portalSearchUrl("boamp", "a&b=c").includes("&b=c"));

const readiness = (statuses: string[], checks = 0, passed = 0) =>
  ({
    current_version_number: 1,
    supplier_summary: { total_evaluations: checks, compliant_count: passed, non_compliant_count: checks - passed },
    bid_sections: statuses.map((status) => ({ status })),
  }) as BidReadinessResponse;
const states = (r: BidReadinessResponse) => pipelineSteps(r, "en").map((s) => s.state);

// A fresh import has done nothing beyond holding the notice.
assert.deepEqual(states(readiness(["DRAFT", "DRAFT"])), ["done", "todo", "todo", "todo"]);
assert.deepEqual(states(readiness([])), ["done", "todo", "todo", "todo"]);
assert.deepEqual(states(readiness(["IN_REVIEW", "DRAFT"], 3, 0)), ["done", "attention", "active", "todo"]);
assert.deepEqual(states(readiness(["APPROVED", "NEEDS_REAPPROVAL"], 3, 2)), ["done", "done", "attention", "todo"]);
assert.deepEqual(states(readiness(["APPROVED", "APPROVED"], 3, 2)), ["done", "done", "done", "active"]);

console.log("tender_screens.check: ok");
