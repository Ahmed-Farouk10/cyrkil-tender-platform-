// Self-check for the AI-suggested bid input helpers. Run from the repo root: npx tsx tests/bid_inputs.check.ts
import assert from "node:assert/strict";
import { deadlineKindLabel, droppedText, withConfirmed } from "../apps/web/src/lib/bidInputs";
import type { BidInputItem, BidInputsResponse } from "../apps/web/src/lib/types";

// The removed count is stated, in both languages, singular and plural.
assert.equal(droppedText(3, false), "3 suggestions removed: not supported by the documents");
assert.equal(droppedText(1, false), "1 suggestion removed: not supported by the documents");
assert.equal(droppedText(3, true), "3 suggestions écartées : non étayées par les documents");
assert.equal(droppedText(1, true), "1 suggestion écartée : non étayée par les documents");

assert.equal(deadlineKindLabel("CLOSING", false), "Closing");
assert.equal(deadlineKindLabel("SITE_VISIT", true), "Visite de site");

const item = (key: string): BidInputItem => ({
  item_key: key,
  text: "The supplier shall deliver the pumps within 90 days.",
  citations: [{ chunk_id: "c1", quote: "shall deliver the pumps within 90 days" }],
  kind: null,
  date_text: null,
  verification_status: "NEEDS_REVIEW",
  confirmed_by: null,
});

const before: BidInputsResponse = {
  extraction_id: "e1",
  tender_version_id: "v1",
  provider: "offline_fixture",
  created_at: "2026-12-04T10:00:00Z",
  created_by: "u1",
  kept_count: 2,
  dropped_count: 1,
  mandatory_conditions: [item("mandatory_conditions-0"), item("mandatory_conditions-1")],
  evaluation_criteria: [],
  required_forms: [],
  deadlines: [{ ...item("deadlines-0"), kind: "CLOSING", date_text: "90 days" }],
  sources: [],
  ai_disclosure: "AI SYSTEM — NOT A HUMAN",
};

// Confirming one item marks only that item, and leaves the input untouched.
const after = withConfirmed(before, "mandatory_conditions-1", "u1");
assert.equal(after.mandatory_conditions[1].verification_status, "CONFIRMED");
assert.equal(after.mandatory_conditions[1].confirmed_by, "u1");
assert.equal(after.mandatory_conditions[0].verification_status, "NEEDS_REVIEW");
assert.equal(after.deadlines[0].verification_status, "NEEDS_REVIEW");
assert.equal(before.mandatory_conditions[1].verification_status, "NEEDS_REVIEW");

// An unknown key changes nothing.
assert.deepEqual(withConfirmed(before, "no-such-item", "u1"), before);
