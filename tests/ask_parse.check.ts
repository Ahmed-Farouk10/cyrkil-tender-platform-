// Self-check for the AI ask question parser. Run from the repo root: npx tsx tests/ask_parse.check.ts
import assert from "node:assert/strict";
import { asksForOpen, parseQuestion } from "../apps/web/src/lib/askParse";
import { splitByDeadline } from "../apps/web/src/lib/portalNormalize";

// Normal multi-word question (no country hint, tokens capped at 3).
assert.deepEqual(parseQuestion("industrial solar water pumps inverters"), {
  q: "industrial solar water",
  country: "ALL",
});

// Stop-word removal.
assert.deepEqual(
  parseQuestion("Which active tenders are currently open for medical equipment please?"),
  {
    q: "medical equipment",
    country: "ALL",
  }
);

// Country hint extraction.
assert.deepEqual(parseQuestion("Show me railway signaling contracts in France"), {
  q: "railway signaling",
  country: "FR",
});
assert.deepEqual(parseQuestion("USA hospital IT infrastructure"), {
  q: "hospital it infrastructure",
  country: "US",
});

// Empty / whitespace-only question falls back to defaults.
assert.deepEqual(parseQuestion(""), { q: "all", country: "ALL" });
assert.deepEqual(parseQuestion("   "), { q: "all", country: "ALL" });

// Non-English question (non-ASCII stripped; French with country hint).
assert.deepEqual(parseQuestion("مناقصات الطاقة الشمسية"), {
  q: "all",
  country: "ALL",
});
assert.deepEqual(parseQuestion("Appels d'offres Maroc solaire"), {
  q: "appels offres maroc",
  country: "MA",
});

// Open-tender intent.
assert.equal(asksForOpen("Which water tenders are open in Egypt?"), true);
assert.equal(asksForOpen("Appels d'offres ouverts au Maroc"), true);
assert.equal(asksForOpen("Show me railway signaling contracts in France"), false);
assert.equal(asksForOpen("OpenStack hosting contracts"), false);

// Deadline filter: past ones are closed, missing or unreadable ones are never "open".
const now = new Date("2026-12-03T12:00:00Z");
const notices = [
  "2024-09-03T12:00:00",
  "2023-05-30",
  "2027-01-12T12:00:00",
  "2026-12-04+01:00", // TED date with a zone and no time
  "2026-12-03+14:00", // that day has already ended there
  "2026-12-03", // date only: open through the day
  "2026-12-03T13:00:00+02:00",
  null,
  "See notice",
].map((deadline) => ({ deadline }));
const split = splitByDeadline(notices, now);
assert.deepEqual(
  split.open.map((n) => n.deadline),
  ["2027-01-12T12:00:00", "2026-12-04+01:00", "2026-12-03"]
);
assert.equal(split.undated, 2);

console.log("ask parse OK");
