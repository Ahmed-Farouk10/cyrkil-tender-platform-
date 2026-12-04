// Self-check for the document Q&A helpers. Run from the repo root: npx tsx tests/document_qa.check.ts
import assert from "node:assert/strict";
import { aiWordingLabel, citationLabel, highlightSegments } from "../apps/web/src/lib/documentQa";

// The quote is found whatever whitespace the passage uses, and only the quote is marked.
assert.deepEqual(highlightSegments("Delivery is\nwithin 90 days, per clause 4.", "within 90 days"), [
  { text: "Delivery is\n", marked: false },
  { text: "within 90 days", marked: true },
  { text: ", per clause 4.", marked: false },
]);

// A quote at the very start has no leading unmarked segment.
assert.deepEqual(highlightSegments("Price in EUR.", "Price in EUR"), [
  { text: "Price in EUR", marked: true },
  { text: ".", marked: false },
]);

// A quote the passage does not contain leaves the passage unmarked.
assert.deepEqual(highlightSegments("Delivery is within 90 days.", "within 45 days"), [
  { text: "Delivery is within 90 days.", marked: false },
]);

// Regex characters in the quote are literal, not patterns.
assert.deepEqual(highlightSegments("Fee (VAT incl.) is 5%.", "(VAT incl.)"), [
  { text: "Fee ", marked: false },
  { text: "(VAT incl.)", marked: true },
  { text: " is 5%.", marked: false },
]);

// An empty quote marks nothing.
assert.deepEqual(highlightSegments("Anything.", "   "), [{ text: "Anything.", marked: false }]);

assert.equal(citationLabel(14, "4.2"), "p.14 · 4.2");
assert.equal(citationLabel(3, null), "p.3");

assert.equal(aiWordingLabel(false), "AI wording: check the quote");
assert.equal(aiWordingLabel(true), "Formulation IA : vérifiez la citation");

console.log("document_qa.check.ts: all assertions passed");
