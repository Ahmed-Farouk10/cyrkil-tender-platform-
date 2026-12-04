// Checks for live-search paging. Run from apps/web: npx tsx tests/live_paging.check.ts
// Exits non-zero on the first failed check. Totals below are sample values in the shape each portal reports them,
// not recorded network responses.
import assert from "node:assert/strict";
import {
  FIRST_PAGE_SIZE,
  isPageablePortal,
  MAX_PAGED_RESULTS,
  PAGE_SIZE,
  pageCacheKey,
  pageCount,
  pageRange,
  pagingParam,
} from "../src/lib/livePaging";

const SAMPLE_TOTALS = { ted: 37, boamp: 10, worldbank: 11, samEmpty: 0 };

// Page 3 asks each portal for the right parameter.
assert.deepEqual(pagingParam("TED_EU", 3, PAGE_SIZE), { name: "page", value: 3 });
assert.deepEqual(pagingParam("BOAMP_FR", 3, PAGE_SIZE), { name: "offset", value: 20 });
assert.deepEqual(pagingParam("WORLD_BANK", 3, PAGE_SIZE), { name: "os", value: 20 });
assert.deepEqual(pagingParam("SAM_GOV", 3, PAGE_SIZE), { name: "offset", value: 20 });
// The first page starts at row zero whatever the page size.
assert.deepEqual(pagingParam("SAM_GOV", 1, FIRST_PAGE_SIZE), { name: "offset", value: 0 });

// Page count arithmetic: ceil(total / 10), capped at the portal maximum.
assert.equal(pageCount("TED_EU", 0), 0);
assert.equal(pageCount("WORLD_BANK", SAMPLE_TOTALS.worldbank - 1), 1);
assert.equal(pageCount("WORLD_BANK", SAMPLE_TOTALS.worldbank), 2);
assert.equal(pageCount("TED_EU", SAMPLE_TOTALS.ted), 4);
assert.equal(pageCount("SAM_GOV", SAMPLE_TOTALS.samEmpty), 0);
// Caps checked live: TED 15,000 results, BOAMP 10,000, World Bank capped at 10,000, SAM.gov 1,000 until verified.
assert.equal(pageCount("TED_EU", 50_000), 1_500);
assert.equal(pageCount("BOAMP_FR", 34_456), 1_000);
assert.equal(pageCount("WORLD_BANK", 429_452), MAX_PAGED_RESULTS.WORLD_BANK / PAGE_SIZE);
assert.equal(pageCount("SAM_GOV", 50_000), 100);

// Pager buttons around the current page; null is a gap.
assert.deepEqual(pageRange(1, 3), [1, 2, 3]);
assert.deepEqual(pageRange(1, 10), [1, 2, null, 10]);
assert.deepEqual(pageRange(5, 10), [1, null, 4, 5, 6, null, 10]);

// Each page has its own cache key; the same page of the same search matches regardless of query case.
assert.notEqual(pageCacheKey("TED_EU", "water", "FR", 2), pageCacheKey("TED_EU", "water", "FR", 3));
assert.notEqual(pageCacheKey("TED_EU", "water", "FR", 1), pageCacheKey("BOAMP_FR", "water", "FR", 1));
assert.equal(pageCacheKey("TED_EU", "WATER", "FR", 2), pageCacheKey("TED_EU", "water", "FR", 2));

// Only portals with a real total can be paged.
assert.equal(isPageablePortal("SAM_GOV"), true);
assert.equal(isPageablePortal("SECOP_CO"), false);
assert.equal(isPageablePortal("CANADABUYS_CA"), false);

console.log("live_paging: all checks passed");
