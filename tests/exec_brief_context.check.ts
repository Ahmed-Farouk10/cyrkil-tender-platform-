// Self-check for the executive brief's browser-side context: registry coverage and confirmed signal countries.
// Run from the repo root: npx --yes tsx tests/exec_brief_context.check.ts
import assert from "node:assert/strict";
import { confirmedSignalCountries, registryContext } from "../apps/web/src/lib/execBriefContext";
import type { EarlySignal } from "../apps/web/src/lib/earlySignals";
import type { SignalReviewItem } from "../apps/web/src/lib/types";

// Registry: a high-income country with no connected national portal has no connected source at all.
assert.equal(registryContext("SA").coverage, "NONE");
assert.ok(registryContext("SA").sources.includes("Etimad"));
// Kenya: the World Bank feed is connected there, so coverage is partial even though its national portal is not.
assert.equal(registryContext("KE").coverage, "PARTIAL");
assert.ok(registryContext("KE").sources.includes("PPIP"));
// France: its national portal is connected.
assert.equal(registryContext("FR").coverage, "NATIONAL");

function review(signalId: string, status: "CONFIRMED" | "DISMISSED", source = "WORLD_BANK"): SignalReviewItem {
  return {
    signal_source: source,
    signal_id: signalId,
    status,
    note: null,
    reviewed_by: "u",
    reviewed_by_name: null,
    reviewed_at: "2026-12-01T00:00:00Z",
  };
}

const signals = [
  { id: "P1", country: "Senegal" },
  { id: "P2", country: "Kenya" },
  { id: "P3", country: null },
  { id: "P4", country: "Atlantis" },
] as unknown as EarlySignal[];

// Newest first: a later DISMISSED for P2 overrides an earlier CONFIRMED one; P3 has no country; P4 has no ISO code.
const reviews = [
  review("P2", "DISMISSED"),
  review("P2", "CONFIRMED"),
  review("P1", "CONFIRMED"),
  review("P3", "CONFIRMED"),
  review("P4", "CONFIRMED"),
  review("P5", "CONFIRMED", "OTHER_SOURCE"),
];
assert.deepEqual(confirmedSignalCountries(signals, reviews), [{ signal_id: "P1", country: "SN" }]);
assert.deepEqual(confirmedSignalCountries([], reviews), []);

console.log("exec_brief_context.check.ts: ok");
