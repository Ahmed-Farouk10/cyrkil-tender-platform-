// Run from the repo root: npx tsx tests/signal_review.check.ts
import assert from "node:assert/strict";
import {
  canSave,
  latestReviewBySignal,
  matchesFilter,
} from "../apps/web/src/lib/signalReview";
import type { SignalReviewItem } from "../apps/web/src/lib/types";

const review = (signal_id: string, status: "CONFIRMED" | "DISMISSED", reviewed_at: string): SignalReviewItem => ({
  signal_source: "WORLD_BANK",
  signal_id,
  status,
  note: status === "DISMISSED" ? "Wrong sector" : null,
  reviewed_by: "00000000-0000-0000-0000-000000000001",
  reviewed_by_name: "Reviewer",
  reviewed_at,
});

// Newest first, as core-api lists them: P2 was reviewed twice, the newer decision (DISMISSED) is the current one.
const reviews = [
  review("P2", "DISMISSED", "2026-12-04T10:00:00Z"),
  review("P1", "CONFIRMED", "2026-12-03T10:00:00Z"),
  review("P2", "CONFIRMED", "2026-12-02T10:00:00Z"),
];
const bySignal = latestReviewBySignal(reviews);

assert.equal(bySignal.get("P2")?.status, "DISMISSED", "the newest decision is the current one");
assert.equal(bySignal.get("P1")?.status, "CONFIRMED");
assert.equal(bySignal.has("P3"), false, "an unreviewed signal has no decision");

assert.equal(matchesFilter("P3", bySignal, "ALL"), true);
assert.equal(matchesFilter("P3", bySignal, "UNREVIEWED"), true);
assert.equal(matchesFilter("P1", bySignal, "UNREVIEWED"), false);
assert.equal(matchesFilter("P1", bySignal, "CONFIRMED"), true);
assert.equal(matchesFilter("P2", bySignal, "CONFIRMED"), false, "a dismissed signal is not shown as confirmed");
assert.equal(matchesFilter("P2", bySignal, "DISMISSED"), true);

assert.equal(canSave("CONFIRMED", ""), true, "a confirmation needs no note");
assert.equal(canSave("DISMISSED", "   "), false, "a blank reason does not save a dismissal");
assert.equal(canSave("DISMISSED", "Wrong sector"), true);

console.log("signal review check passed");
