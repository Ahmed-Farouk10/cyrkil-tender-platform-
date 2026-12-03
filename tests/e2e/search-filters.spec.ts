import { expect, test, type Page } from "@playwright/test";
import { bff, expectClean, monitor, SEED_REF } from "./helpers";

/** Live portals are stubbed: these steps check the filters, not what the portals hold today. */
async function stubLiveSearch(page: Page): Promise<void> {
  await page.route("**/api/bff/tenders/live-search*", (route) =>
    route.fulfill({
      json: {
        query: "all", country: "ALL", total_ted: 0, total_boamp: 0, total_worldbank: 0, total_sam: 0,
        checked_at_utc: new Date().toISOString(), items: [],
        sources: { ted: "ok", boamp: "ok", worldbank: "ok", sam: "skipped" },
      },
    })
  );
}

const listRows = (page: Page) => page.getByTestId("search-results").getByText(SEED_REF, { exact: true });

async function searched(page: Page, param: string, value: string, act: () => Promise<unknown>): Promise<void> {
  const live = page.waitForRequest((r) => r.url().includes("/live-search") && new URL(r.url()).searchParams.get(param) === value);
  const list = page.waitForResponse(bff("/api/bff/tenders/search", "GET"));
  await act();
  await live;
  expect(new URL((await list).url()).searchParams.get(param)).toBe(value);
  await expect(page.getByTestId("search-results")).toHaveAttribute("aria-busy", "false");
}

test("sector filter narrows the tender list and reaches the portals", async ({ page }) => {
  const m = monitor(page);
  await stubLiveSearch(page);
  await page.goto("/?view=search");
  const sector = page.getByTestId("search-sector-filter");

  await searched(page, "sector", "industrial-machinery", () => sector.selectOption("industrial-machinery"));
  await expect(listRows(page)).toBeVisible();
  await searched(page, "sector", "fertilisers", () => sector.selectOption("fertilisers"));
  await expect(listRows(page)).toHaveCount(0);
  expectClean(m);
});

test("buyer filter matches part of the buyer name", async ({ page }) => {
  const m = monitor(page);
  await stubLiveSearch(page);
  const tenders = await (await page.request.get("/api/bff/tenders")).json();
  const buyer: string = tenders.items.find((t: { external_ref: string }) => t.external_ref === SEED_REF).buyer_name;
  const part = buyer.split(/\s+/).slice(0, 2).join(" ").toLowerCase();

  await page.goto("/?view=search");
  const input = page.getByTestId("search-buyer-filter");
  await input.fill(part);
  await searched(page, "buyer", part, () => input.press("Enter"));
  await expect(listRows(page)).toBeVisible();
  await input.fill("no such buyer anywhere");
  await searched(page, "buyer", "no such buyer anywhere", () => input.press("Enter"));
  await expect(listRows(page)).toHaveCount(0);
  expectClean(m);
});

test("Ask states the filters it applied", async ({ page }) => {
  const m = monitor(page);
  await page.goto("/?view=search");
  await page.getByTestId("ask-mode-btn").click();
  await page.getByTestId("ask-question-input").fill("open fertiliser tenders in Africa this month");
  await page.getByTestId("clause-search-btn").click();
  const now = new Date();
  const lastDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
  );
  await expect(page.getByTestId("ask-applied-filters")).toHaveText(
    `Filters applied: Open, Africa (54 countries), Fertilisers, closing by ${lastDay}`,
    { timeout: 60_000 }
  );
  expectClean(m);
});

test("product search shows demand, supply and importing markets with their sources", async ({ page }) => {
  const m = monitor(page);
  await stubLiveSearch(page);
  // UN Comtrade is called server-side; the browser's request to our route is stubbed.
  await page.route("**/api/bff/market/imports*", (route) =>
    route.fulfill({
      json: {
        status: "ok", hs_code: "841370", hs_description: "Centrifugal pumps", year: 2025, reporting_countries: 1,
        retrieved_at_utc: new Date().toISOString(), items: [{ country_iso3: "FRA", name: "France", value_usd: "1000" }],
      },
    })
  );
  await page.goto("/?view=search");
  await page.getByTestId("product-mode-btn").click();
  await page.getByTestId("product-input").fill("8413.70");
  await page.getByTestId("product-search-btn").click();
  await expect(page.getByTestId("product-demand")).toContainText(SEED_REF);
  await expect(page.getByTestId("product-supply")).toContainText("HS 8413.70");
  await expect(page.getByTestId("product-markets")).toContainText("Source: UN Comtrade public API");
  expectClean(m);
});
