// Run from the repo root: npx tsx tests/private_tender.check.ts
import assert from "node:assert/strict";
import { buildPrivateTenderPayload, zonedWallTimeToUtcIso, type PrivateTenderForm } from "../apps/web/src/lib/privateTender";

const base: PrivateTenderForm = {
  title: "  Pump supply  ",
  buyerName: "Ministry X ",
  buyerCountry: "FR",
  sectorCode: "42122220-8",
  closeDate: "",
  closeTime: "",
  timeZone: "",
};

// No deadline: nothing is invented.
const none = buildPrivateTenderPayload(base);
assert.ok(none.ok);
assert.equal(none.payload.closing_at_utc, null);
assert.equal(none.payload.title, "Pump supply");
assert.equal(none.payload.buyer_name, "Ministry X");

// Date only: end of day, flagged as no published time or zone (no time invented).
const dateOnly = buildPrivateTenderPayload({ ...base, closeDate: "2026-09-30" });
assert.ok(dateOnly.ok);
assert.equal(dateOnly.payload.closing_at_utc, "2026-09-30T23:59:59Z");
assert.equal(dateOnly.payload.closing_time_published, false);
assert.equal(dateOnly.payload.buyer_timezone, null);

// Time without a zone is never guessed.
assert.deepEqual(buildPrivateTenderPayload({ ...base, closeDate: "2026-09-30", closeTime: "17:00" }), {
  ok: false,
  error: "TIME_NEEDS_TIMEZONE",
});
assert.deepEqual(
  buildPrivateTenderPayload({ ...base, closeDate: "2026-09-30", closeTime: "17:00", timeZone: "Mars/Olympus" }),
  { ok: false, error: "TIMEZONE_INVALID" }
);
assert.deepEqual(buildPrivateTenderPayload({ ...base, closeDate: "2026-02-30", closeTime: "10:00", timeZone: "UTC" }), {
  ok: false,
  error: "DATE_INVALID",
});

// Wall time to UTC, summer and winter time in Paris (UTC+2 in summer, UTC+1 in winter).
assert.equal(zonedWallTimeToUtcIso("2026-07-01", "12:00", "Europe/Paris"), "2026-07-01T10:00:00.000Z");
assert.equal(zonedWallTimeToUtcIso("2026-01-15", "12:00", "Europe/Paris"), "2026-01-15T11:00:00.000Z");
// UTC and a zone without DST.
assert.equal(zonedWallTimeToUtcIso("2026-03-10", "09:30", "UTC"), "2026-03-10T09:30:00.000Z");
assert.equal(zonedWallTimeToUtcIso("2026-03-10", "09:30", "Asia/Kolkata"), "2026-03-10T04:00:00.000Z");

const full = buildPrivateTenderPayload({
  ...base,
  closeDate: "2026-07-01",
  closeTime: "12:00",
  timeZone: "Europe/Paris",
});
assert.ok(full.ok);
assert.equal(full.payload.closing_at_utc, "2026-07-01T10:00:00.000Z");
assert.equal(full.payload.closing_time_published, true);
assert.ok(full.payload.buyer_timezone);

// Items: blank rows are dropped; quantity and unit are sent only as typed; nothing is estimated.
const withItems = buildPrivateTenderPayload({
  ...base,
  items: [
    { description: "  Pump, 2-stage  ", quantity: "40", unit: " UNIT " },
    { description: "", quantity: "", unit: "" },
    { description: "Spare seal kit", quantity: "", unit: "" },
  ],
});
assert.ok(withItems.ok);
assert.deepEqual(withItems.payload.items, [
  { description: "Pump, 2-stage", quantity: "40", unit: "UNIT" },
  { description: "Spare seal kit", quantity: null, unit: null },
]);

// A quantity with no description, a zero quantity or too many decimals is refused, not repaired.
assert.deepEqual(buildPrivateTenderPayload({ ...base, items: [{ description: "", quantity: "5", unit: "" }] }), {
  ok: false,
  error: "ITEM_INVALID",
});
assert.deepEqual(buildPrivateTenderPayload({ ...base, items: [{ description: "Motor", quantity: "0", unit: "" }] }), {
  ok: false,
  error: "ITEM_INVALID",
});
assert.deepEqual(buildPrivateTenderPayload({ ...base, items: [{ description: "Motor", quantity: "1.00001", unit: "" }] }), {
  ok: false,
  error: "ITEM_INVALID",
});

console.log("private tender check OK");
