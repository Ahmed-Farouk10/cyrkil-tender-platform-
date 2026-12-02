// Run from the repo root: npx tsx tests/percent.check.ts
import assert from "node:assert/strict";
import { isPercentageInRange, percentToDecimalFraction } from "../apps/web/src/lib/percent";

for (const [pct, frac] of [["5", "0.05"], ["12.5", "0.125"], [".5", "0.005"], ["100", "1.00"], ["0", "0.00"], ["007", "0.07"]]) {
  assert.equal(percentToDecimalFraction(pct), frac, pct);
}
for (const ok of ["0", "5", "99.99", "100", "100.000", ".5"]) assert.ok(isPercentageInRange(ok), ok);
for (const bad of ["100.01", "101", "1000", "-1", "abc", "5%", ""]) assert.ok(!isPercentageInRange(bad), bad);
console.log("percent check OK");
