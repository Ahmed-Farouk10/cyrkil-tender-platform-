// Run from the repo root: npx tsx tests/early_signals.check.ts
import assert from "node:assert/strict";
import { parseWorldBankPipeline, WORLD_BANK_PIPELINE_URL } from "../apps/web/src/lib/earlySignals";

// Saved from the World Bank Projects API (status_exact=Pipeline, rows=3), as published.
const FIXTURE = {
  rows: 3,
  os: "0",
  page: "1",
  total: "700",
  projects: {
    P121012: {
      id: "P121012",
      countryname: ["Republic of Peru"],
      project_name: "Saving Glaciers: Artisanal Industry Aims to Stop the Melt and Save Water",
      totalamt: "0",
      url: "https://projects.worldbank.org/en/projects-operations/project-detail/P121012",
      status: "Pipeline",
    },
    P179721: {
      id: "P179721",
      countryname: ["Caribbean"],
      project_name: "Regional Caribbean Catastrophe Bond for Increased Financial  Resilence to Natural Disasters and Climate Change",
      totalamt: "0",
      url: "https://projects.worldbank.org/en/projects-operations/project-detail/P179721",
      status: "Pipeline",
    },
    P180846: {
      id: "P180846",
      countryname: ["Republic of Colombia"],
      project_name: "Colombia Solid Waste Management Climate Finance",
      totalamt: "0",
      url: "https://projects.worldbank.org/en/projects-operations/project-detail/P180846",
      status: "Pipeline",
    },
  },
  facets: {},
};

const signals = parseWorldBankPipeline(FIXTURE);
assert.equal(signals.length, 3);
assert.deepEqual(signals[0], {
  id: "P121012",
  project: "Saving Glaciers: Artisanal Industry Aims to Stop the Melt and Save Water",
  country: "Republic of Peru",
  amount: null, // "0" is not a published amount
  status: "Pipeline",
  board_approval_on: null,
  official_url: "https://projects.worldbank.org/en/projects-operations/project-detail/P121012",
});
assert.equal(signals[1].project.includes("Resilence"), true, "project names are kept as published");

// A published amount is kept as published, and a board date is read when present.
const published = parseWorldBankPipeline({
  projects: { P1: { id: "P1", project_name: "Water Supply", countryname: "Kenya", totalamt: "25000000", boardapprovaldate: "2027-03-01T00:00:00Z", status: "Pipeline", url: "https://projects.worldbank.org/en/projects-operations/project-detail/P1" } },
});
assert.equal(published[0].amount, "25000000");
assert.equal(published[0].country, "Kenya");
assert.equal(published[0].board_approval_on, "2027-03-01T00:00:00Z");

// Rows without an id or name are dropped, never shown half-filled.
assert.equal(parseWorldBankPipeline({ projects: { X: { id: "X" }, Y: { project_name: "No id" } } }).length, 0);

// A link outside the World Bank project pages is replaced by the official project page built from the id.
const foreign = parseWorldBankPipeline({ projects: [{ id: "P9", project_name: "Odd link", url: "https://example.com/x", totalamt: "abc" }] });
assert.equal(foreign[0].official_url, "https://projects.worldbank.org/en/projects-operations/project-detail/P9");
assert.equal(foreign[0].amount, null);

// Unexpected bodies give an empty list, not an error.
assert.deepEqual(parseWorldBankPipeline(null), []);
assert.deepEqual(parseWorldBankPipeline("oops"), []);
assert.deepEqual(parseWorldBankPipeline({}), []);

assert.match(WORLD_BANK_PIPELINE_URL, /^https:\/\/search\.worldbank\.org\/api\/v2\/projects\?/);
console.log("early signals check OK");
