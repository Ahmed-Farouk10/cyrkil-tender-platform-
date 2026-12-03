import { expect, test, type Page } from "@playwright/test";
import { bff, expectClean, monitor, SEED_REF, SEED_TENDER_ID } from "./helpers";

const NOTICE = {
  id: "TED_EU:999999-2026",
  portal: "TED_EU",
  external_ref: "999999-2026",
  title: "E2E stub: supply of submersible water pumps",
  buyer_name: "E2E Stub Water Authority",
  country: "FR",
  cpv_codes: ["42122220"],
  published_on: "2026-11-01",
  deadline: "2027-01-15T12:00:00Z",
  official_url: "https://ted.europa.eu/en/notice/-/detail/999999-2026",
};

const query = (page: Page) => new URL(page.url()).searchParams.get("q");

/** The live portals are flaky: either notices render or a portal says it is unavailable. */
async function expectSearchSettled(page: Page): Promise<void> {
  const results = page.getByTestId("search-results");
  await expect(results).toHaveAttribute("aria-busy", "false", { timeout: 60_000 });
  const unavailable = page.getByRole("status").filter({ hasText: /unavailable$/ });
  await expect(page.getByTestId("live-portal-results").or(unavailable).first()).toBeVisible();
}

test("Tenders home to Search: URL state survives back and refresh", async ({ page }) => {
  const m = monitor(page);

  await test.step("home lists the seed tender with its deadline", async () => {
    await page.goto("/");
    const row = page.getByTestId(`tender-row-${SEED_REF}`);
    await expect(row).toContainText("SIMULATED TRIAL SEED");
    await expect(row).toContainText(/Deadline.*\b20\d{2}\b/s);
    await expect(row).not.toContainText("Not published");
  });

  await test.step("Search opens with an empty, focused box", async () => {
    await page.getByTestId("nav-search").click();
    const input = page.getByTestId("clause-search-input");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await expect(page).toHaveURL(/view=search/);
    expect(query(page)).toBeNull();
  });

  await test.step("an example chip runs a search and puts q in the URL", async () => {
    const searched = page.waitForResponse(bff("/api/bff/tenders/live-search", "GET"), { timeout: 60_000 });
    await page.getByRole("button", { name: "water pumps", exact: true }).click();
    await expect.poll(() => query(page)).toBe("water pumps");
    expect((await searched).status()).toBe(200);
    await expectSearchSettled(page);
  });

  await test.step("back keeps the search", async () => {
    await page.getByTestId("nav-tenders").click();
    await expect(page.getByTestId("tender-list-view")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("clause-search-input")).toHaveValue("water pumps");
    expect(query(page)).toBe("water pumps");
    await expectSearchSettled(page);
  });

  await test.step("refresh keeps the search", async () => {
    await page.reload();
    await expect(page.getByTestId("clause-search-input")).toHaveValue("water pumps");
    expect(query(page)).toBe("water pumps");
    await expectSearchSettled(page);
  });

  expectClean(m);
});

test("importing a live notice shows one Next step button", async ({ page }) => {
  const m = monitor(page);
  await page.route("**/api/bff/tenders/live-search*", (route) =>
    route.fulfill({
      json: {
        query: "water pumps", country: "ALL", total_ted: 1, total_boamp: 0, total_worldbank: 0, total_sam: 0,
        checked_at_utc: new Date().toISOString(), items: [NOTICE],
        sources: { ted: "ok", boamp: "ok", worldbank: "ok", sam: "skipped" },
      },
    })
  );
  // The real route re-fetches the notice from TED server-side, which page.route cannot reach.
  // The stub "imports" onto the seed tender so the follow-on workspace and readiness calls are real.
  await page.route("**/api/bff/tenders/import-live", (route) =>
    route.fulfill({
      json: {
        tender_id: SEED_TENDER_ID, external_ref: NOTICE.external_ref, created: true,
        clauses_imported: 1, is_simulated_seed: false, ai_provider: "offline_fixture",
      },
    })
  );

  await page.goto("/?view=search");
  await page.getByRole("button", { name: "water pumps", exact: true }).click();
  const imported = page.waitForRequest("**/api/bff/tenders/import-live");
  await page.getByTestId(`import-live-btn-${NOTICE.external_ref}`).click();
  expect((await imported).postDataJSON()).toMatchObject({ portal: "TED_EU", external_ref: NOTICE.external_ref });

  const banner = page.getByTestId("tender-imported-banner");
  await expect(banner).toContainText(NOTICE.external_ref);
  // The banner only confirms; the workspace holds the single next step.
  await expect(banner.getByRole("button")).toHaveCount(1); // dismiss
  await expect(page.getByRole("button", { name: /^Next step:/ })).toHaveCount(1);
  await expect(page).toHaveURL(new RegExp(`view=workspace&tender=${SEED_TENDER_ID}`));
  expectClean(m);
});
