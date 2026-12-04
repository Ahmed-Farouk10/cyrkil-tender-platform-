// Self-check for the company dossier's display rules. Run from the repo root: npx --yes tsx tests/company_dossier.check.ts
import assert from "node:assert/strict";
import { canConfirmFact, errorCodeOf, formatRatePercent, groupFactsByKind } from "../apps/web/src/lib/companies";

type Fact = Parameters<typeof groupFactsByKind>[0][number];
const fact = (id: string, kind: string, status: "VERIFIED" | "NEEDS_REVIEW" = "VERIFIED", recordedBy: string | null = "Amina"): Fact =>
  ({ id, kind, status, recorded_by_name: recordedBy }) as Fact;

// Kinds follow the dossier order; kinds not in the order come last; facts keep the server's order within a kind.
const groups = groupFactsByKind([
  fact("a", "OTHER"),
  fact("b", "LEI"),
  fact("c", "LEGAL_NAME"),
  fact("d", "LEI"),
  fact("e", "UNKNOWN_KIND"),
]);
assert.deepEqual(
  groups.map((group) => group.kind),
  ["LEGAL_NAME", "LEI", "OTHER", "UNKNOWN_KIND"]
);
assert.deepEqual(
  groups[1].facts.map((item) => item.id),
  ["b", "d"]
);
assert.deepEqual(groupFactsByKind([]), []);

// A second person confirms a fact: the recorder cannot, and verified facts need nothing.
assert.equal(canConfirmFact(fact("x", "LEI", "NEEDS_REVIEW", "Amina"), "Amina"), false);
assert.equal(canConfirmFact(fact("x", "LEI", "NEEDS_REVIEW", "Amina"), "Karim"), true);
assert.equal(canConfirmFact(fact("x", "LEI", "VERIFIED", "Amina"), "Karim"), false);
// Unknown signed-in name: offer the button and let the server decide.
assert.equal(canConfirmFact(fact("x", "LEI", "NEEDS_REVIEW", "Amina"), null), true);

// Rates: decimal text becomes a whole percentage; missing or unreadable rates show nothing.
assert.equal(formatRatePercent("0.3333"), "33%");
assert.equal(formatRatePercent("1.0000"), "100%");
assert.equal(formatRatePercent("0.0000"), "0%");
assert.equal(formatRatePercent(null), null);
assert.equal(formatRatePercent("not a number"), null);

// The backend error code comes from a BFF error detail object, and only from one.
assert.equal(errorCodeOf({ code: "SAME_PERSON_CANNOT_CONFIRM" }), "SAME_PERSON_CANNOT_CONFIRM");
assert.equal(errorCodeOf({ message: "no code here" }), null);
assert.equal(errorCodeOf({ code: 42 }), null);
assert.equal(errorCodeOf("LEI_NOT_FOUND"), null);
assert.equal(errorCodeOf(null), null);

console.log("company_dossier.check: ok");
